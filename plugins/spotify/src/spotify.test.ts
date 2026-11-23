import { describe, expect, it, vi } from "vitest";
import {
  authorizeUrl,
  codeChallenge,
  describeError,
  pickImage,
  readCallback,
  SpotifyClient,
  type TokenStore,
  type Tokens,
} from "./spotify";

function memoryStore(initial?: Tokens & { clientId: string }): TokenStore & { value?: unknown } {
  const s = {
    value: initial as (Tokens & { clientId: string }) | undefined,
    load: async () => s.value,
    save: async (t: Tokens & { clientId: string }) => {
      s.value = t;
    },
    clear: async () => {
      s.value = undefined;
    },
  };
  return s;
}

const json = (status: number, body: unknown) =>
  new Response(body === null ? null : JSON.stringify(body), { status });

describe("login", () => {
  it("calcula o code_challenge do PKCE (exemplo da RFC 7636)", async () => {
    expect(await codeChallenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")).toBe(
      "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
    );
  });

  it("monta o endereço de login com PKCE, state e escopos", () => {
    const url = new URL(
      authorizeUrl({
        clientId: "abc",
        redirectUri: "https://x/oauth.html",
        challenge: "c",
        state: "s",
      }),
    );
    expect(url.origin + url.pathname).toBe("https://accounts.spotify.com/authorize");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("redirect_uri")).toBe("https://x/oauth.html");
    expect(url.searchParams.get("scope")).toContain("user-modify-playback-state");
  });

  it("lê a volta do login: código, recusa e state diferente", () => {
    expect(readCallback("https://x/oauth.html?code=123&state=s", "s")).toBe("123");
    expect(() => readCallback("https://x/oauth.html?error=access_denied&state=s", "s")).toThrow(
      /não autorizou/,
    );
    expect(() => readCallback("https://x/oauth.html?code=123&state=outro", "s")).toThrow(
      /não confere/,
    );
  });
});

describe("SpotifyClient", () => {
  const fresh = {
    accessToken: "a1",
    refreshToken: "r1",
    expiresAt: Date.now() + 3_600_000,
    clientId: "c",
  };

  it("renova o token vencido antes de chamar a API", async () => {
    const store = memoryStore({ ...fresh, expiresAt: Date.now() - 1 });
    const fetcher = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      if (String(url).endsWith("/api/token")) {
        expect(String(init?.body)).toContain("grant_type=refresh_token");
        return json(200, { access_token: "a2", expires_in: 3600, refresh_token: "r2" });
      }
      expect((init?.headers as Record<string, string> | undefined)?.Authorization ?? "").toBe(
        "Bearer a2",
      );
      return json(200, { display_name: "Ana" });
    });
    const client = new SpotifyClient(store, fetcher as typeof fetch);
    expect(await client.request("GET", "/me")).toEqual({ display_name: "Ana" });
    expect(store.value).toMatchObject({ accessToken: "a2", refreshToken: "r2", clientId: "c" });
  });

  it("204 vira null (nada tocando) e erros viram mensagens", async () => {
    const store = memoryStore(fresh);
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(json(204, null))
      .mockResolvedValueOnce(json(403, { error: { status: 403, reason: "PREMIUM_REQUIRED" } }));
    const client = new SpotifyClient(store, fetcher as unknown as typeof fetch);
    expect(await client.request("GET", "/me/player")).toBeNull();
    await expect(client.request("PUT", "/me/player/play")).rejects.toThrow(/Premium/);
  });

  it("acesso revogado apaga a conexão guardada", async () => {
    const store = memoryStore({ ...fresh, expiresAt: 0 });
    const fetcher = vi.fn(async () => json(400, { error: "invalid_grant" }));
    const client = new SpotifyClient(store, fetcher as unknown as typeof fetch);
    await expect(client.request("GET", "/me")).rejects.toThrow(/Conecte de novo/);
    expect(store.value).toBeUndefined();
  });
});

describe("ajudantes", () => {
  it("escolhe a menor imagem grande o bastante", () => {
    const images = [
      { url: "g", width: 640 },
      { url: "p", width: 64 },
      { url: "m", width: 300 },
    ];
    expect(pickImage(images, 100)).toBe("m");
    expect(pickImage(images, 1000)).toBe("g");
    expect(pickImage(null)).toBeNull();
  });

  it("explica o aparelho parado", () => {
    expect(describeError(404, "NO_ACTIVE_DEVICE")).toMatch(/Abra o Spotify/);
  });
});
