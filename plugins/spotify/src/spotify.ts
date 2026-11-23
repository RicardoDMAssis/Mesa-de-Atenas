/*
 * Conexão com o Spotify: login OAuth com PKCE (sem segredo no app) e chamadas à Web API.
 * Nada aqui toca na tela; o login em si (abrir a página do Spotify) é feito pelo app.
 */

export const SCOPES = [
  "user-read-playback-state",
  "user-modify-playback-state",
  "user-read-currently-playing",
  "playlist-read-private",
  "playlist-read-collaborative",
];

const ACCOUNTS = "https://accounts.spotify.com";
const API = "https://api.spotify.com/v1";

export interface Tokens {
  accessToken: string;
  refreshToken: string;
  /** Quando o token de acesso vence (ms desde 1970). */
  expiresAt: number;
}

// ---------- PKCE ----------

function base64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function randomString(bytes = 48): string {
  return base64url(crypto.getRandomValues(new Uint8Array(bytes)));
}

export async function codeChallenge(verifier: string): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return base64url(new Uint8Array(hash));
}

export function authorizeUrl(o: {
  clientId: string;
  redirectUri: string;
  challenge: string;
  state: string;
}): string {
  const params = new URLSearchParams({
    client_id: o.clientId,
    response_type: "code",
    redirect_uri: o.redirectUri,
    code_challenge_method: "S256",
    code_challenge: o.challenge,
    state: o.state,
    scope: SCOPES.join(" "),
  });
  return `${ACCOUNTS}/authorize?${params}`;
}

/** Lê a volta do login. Devolve o `code`, ou lança um erro em linguagem de usuário. */
export function readCallback(callbackUrl: string, state: string): string {
  const params = new URL(callbackUrl).searchParams;
  if (params.get("state") !== state) throw new Error("O login não confere. Tente de novo.");
  const error = params.get("error");
  if (error === "access_denied") throw new Error("Você não autorizou o acesso.");
  if (error) throw new Error(`O Spotify recusou o login (${error}).`);
  const code = params.get("code");
  if (!code) throw new Error("O Spotify não devolveu o código de acesso.");
  return code;
}

type Fetch = typeof fetch;

async function tokenRequest(fetcher: Fetch, body: Record<string, string>): Promise<Tokens> {
  const res = await fetcher(`${ACCOUNTS}/api/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(body),
  });
  const data = (await res.json().catch(() => ({}))) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    error?: string;
    error_description?: string;
  };
  if (!res.ok || !data.access_token) {
    throw new TokenError(data.error ?? `http_${res.status}`, data.error_description);
  }
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token ?? body.refresh_token ?? "",
    expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000,
  };
}

export class TokenError extends Error {
  constructor(
    readonly code: string,
    description?: string,
  ) {
    super(description || code);
    this.name = "TokenError";
  }
}

export function exchangeCode(
  fetcher: Fetch,
  o: { clientId: string; code: string; redirectUri: string; verifier: string },
): Promise<Tokens> {
  return tokenRequest(fetcher, {
    grant_type: "authorization_code",
    code: o.code,
    redirect_uri: o.redirectUri,
    client_id: o.clientId,
    code_verifier: o.verifier,
  });
}

export function refreshTokens(fetcher: Fetch, clientId: string, refreshToken: string) {
  return tokenRequest(fetcher, {
    grant_type: "refresh_token",
    refresh_token: refreshToken,
    client_id: clientId,
  });
}

// ---------- Web API ----------

/** Erro da API já traduzido para o usuário. */
export class SpotifyError extends Error {
  constructor(
    readonly status: number,
    readonly reason: string,
    message: string,
  ) {
    super(message);
    this.name = "SpotifyError";
  }
}

export function describeError(status: number, reason = ""): string {
  if (reason === "PREMIUM_REQUIRED" || (status === 403 && /premium/i.test(reason))) {
    return "Controlar a música por aqui precisa do Spotify Premium. Você ainda vê o que está tocando.";
  }
  if (reason === "NO_ACTIVE_DEVICE" || status === 404) {
    return "Nenhum aparelho tocando. Abra o Spotify no celular ou no computador e volte aqui.";
  }
  if (status === 429) return "Muitos pedidos ao Spotify. Espere alguns segundos.";
  if (status === 401) return "A conexão com o Spotify expirou. Conecte de novo.";
  if (status === 403) {
    return "O Spotify não permitiu. Se o app do Spotify estiver em modo de desenvolvimento, sua conta precisa estar na lista de usuários dele.";
  }
  if (status >= 500) return "O Spotify não respondeu. Tente de novo em instantes.";
  return "Não foi possível falar com o Spotify.";
}

/** Onde o plugin guarda a conexão (o `storage` do app). */
export interface TokenStore {
  load(): Promise<(Tokens & { clientId: string }) | undefined>;
  save(tokens: Tokens & { clientId: string }): Promise<void>;
  clear(): Promise<void>;
}

/**
 * Cliente da Web API: renova o token antes de vencer e uma vez de novo se o Spotify recusar.
 * Painel, tela e quadro do Início rodam juntos e dividem a conexão guardada: se a renovação
 * falhar, relê a conexão (outro pode ter renovado antes).
 */
export class SpotifyClient {
  private refreshing: Promise<string> | null = null;

  constructor(
    private store: TokenStore,
    private fetcher: Fetch = fetch.bind(globalThis),
  ) {}

  private async token(force = false): Promise<string> {
    const saved = await this.store.load();
    if (!saved) throw new SpotifyError(401, "NOT_CONNECTED", describeError(401));
    if (!force && saved.expiresAt - Date.now() > 60_000) return saved.accessToken;
    this.refreshing ??= (async () => {
      try {
        const fresh = await refreshTokens(this.fetcher, saved.clientId, saved.refreshToken);
        await this.store.save({ ...fresh, clientId: saved.clientId });
        return fresh.accessToken;
      } catch (error) {
        const again = await this.store.load();
        if (again && again.refreshToken !== saved.refreshToken && again.expiresAt > Date.now()) {
          return again.accessToken;
        }
        if (error instanceof TokenError && error.code === "invalid_grant") {
          await this.store.clear();
          throw new SpotifyError(401, "REVOKED", describeError(401));
        }
        throw new SpotifyError(0, "NETWORK", describeError(0));
      } finally {
        this.refreshing = null;
      }
    })();
    return this.refreshing;
  }

  async request<T = unknown>(
    method: "GET" | "PUT" | "POST",
    path: string,
    body?: unknown,
  ): Promise<T | null> {
    for (let attempt = 0; ; attempt++) {
      const token = await this.token(attempt > 0);
      let res: Response;
      try {
        res = await this.fetcher(`${API}${path}`, {
          method,
          headers: {
            Authorization: `Bearer ${token}`,
            ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
          },
          body: body !== undefined ? JSON.stringify(body) : undefined,
        });
      } catch {
        throw new SpotifyError(0, "NETWORK", "Sem conexão com a internet.");
      }
      if (res.status === 401 && attempt === 0) continue;
      if (res.status === 204 || res.status === 202) return null;
      const text = await res.text();
      const data = text ? (JSON.parse(text) as unknown) : null;
      if (res.ok) return data as T;
      const reason = (data as { error?: { reason?: string; message?: string } } | null)?.error;
      throw new SpotifyError(
        res.status,
        reason?.reason ?? reason?.message ?? "",
        describeError(res.status, reason?.reason ?? reason?.message),
      );
    }
  }
}

// ---------- tipos (só os campos usados) ----------

export interface Image {
  url: string;
  width?: number | null;
}
export interface Device {
  id: string | null;
  name: string;
  type: string;
  is_active: boolean;
  is_restricted: boolean;
  supports_volume?: boolean;
  volume_percent: number | null;
}
export interface PlaybackState {
  is_playing: boolean;
  progress_ms: number | null;
  device: Device;
  currently_playing_type: "track" | "episode" | "ad" | "unknown";
  item: {
    name: string;
    duration_ms: number;
    artists?: { name: string }[];
    album?: { images: Image[] };
    show?: { name: string; images: Image[] };
    images?: Image[];
  } | null;
  actions?: { disallows?: Record<string, boolean> };
}
export interface Playlist {
  id: string;
  name: string;
  uri: string;
  images: Image[] | null;
  owner?: { display_name?: string };
}

/** A menor imagem com pelo menos `min` px (ou a maior que houver). */
export function pickImage(images: Image[] | null | undefined, min = 64): string | null {
  if (!images?.length) return null;
  const sorted = [...images].sort((a, b) => (a.width ?? 0) - (b.width ?? 0));
  return (sorted.find((i) => (i.width ?? 0) >= min) ?? sorted.at(-1))?.url ?? null;
}

export function formatTime(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
