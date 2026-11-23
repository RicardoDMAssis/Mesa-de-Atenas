/*
 * SoundCloud pelo player oficial (Widget): sem chave, sem login e sem cota da API. O app fala
 * com o player por postMessage, no formato de https://w.soundcloud.com/player/api.js:
 * mensagens `{"method": ..., "value": ...}` em JSON.
 */

export const WIDGET_ORIGIN = "https://w.soundcloud.com";

/** Eventos do player que o app acompanha. */
export const WIDGET_EVENTS = ["play", "pause", "finish", "error"] as const;

/**
 * Confere e normaliza um endereço do SoundCloud (música, playlist ou perfil). Devolve `null` se
 * não for do SoundCloud.
 */
export function normalizeSoundCloudUrl(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  const path = url.pathname.replace(/\/+$/, "");
  if (url.hostname === "api.soundcloud.com") {
    return /^\/(tracks|playlists|users)\/\d+$/.test(path)
      ? `https://api.soundcloud.com${path}`
      : null;
  }
  if (!["soundcloud.com", "www.soundcloud.com", "m.soundcloud.com"].includes(url.hostname)) {
    return null;
  }
  // Perfil, música ou playlist: /usuario, /usuario/musica, /usuario/sets/playlist (e o
  // final /s-xxxx de links privados compartilhados).
  if (!/^\/[\w-]+(\/(sets\/)?[\w-]+(\/s-\w+)?)?$/.test(path)) return null;
  return `https://soundcloud.com${path}`;
}

export function widgetSrc(url: string, autoPlay = true): string {
  const params = new URLSearchParams({
    url,
    auto_play: String(autoPlay),
    visual: "false",
    show_comments: "false",
    show_teaser: "false",
    hide_related: "true",
    show_reposts: "false",
    color: "#5b4bd6",
  });
  return `${WIDGET_ORIGIN}/player/?${params}`;
}

/** Lê uma mensagem do player (texto JSON). */
export function parseWidgetMessage(data: unknown): { method: string; value: unknown } | null {
  if (typeof data !== "string") return null;
  try {
    const msg = JSON.parse(data) as { method?: unknown; value?: unknown };
    return typeof msg.method === "string" ? { method: msg.method, value: msg.value } : null;
  } catch {
    return null;
  }
}

/** Dados da música atual, como o player devolve em `getCurrentSound`. */
export function trackOf(value: unknown) {
  const v = value as {
    title?: unknown;
    user?: { username?: unknown };
    permalink_url?: unknown;
    artwork_url?: unknown;
  } | null;
  if (!v || typeof v.title !== "string") return null;
  const str = (x: unknown) => (typeof x === "string" ? x : null);
  return {
    title: v.title,
    artist: str(v.user?.username) ?? "",
    url: str(v.permalink_url),
    artwork: str(v.artwork_url),
  };
}
