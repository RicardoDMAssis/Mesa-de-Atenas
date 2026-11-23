/** Sugestões para estudar (perfis oficiais conferidos em 2026-11). */
export interface Station {
  url: string;
  title: string;
  description: string;
}

export const SUGGESTIONS: Station[] = [
  {
    url: "https://soundcloud.com/lofi_girl",
    title: "Lofi Girl",
    description: "Lo-fi para estudar e relaxar",
  },
  {
    url: "https://soundcloud.com/chillhopdotcom",
    title: "Chillhop Music",
    description: "Lo-fi e jazz tranquilo",
  },
  {
    url: "https://soundcloud.com/relaxdaily",
    title: "relaxdaily",
    description: "Piano e ambiente calmo para foco",
  },
  {
    url: "https://soundcloud.com/liamhiggo",
    title: "Liam Higgo",
    description: "Piano instrumental",
  },
];

/** Máximo de links guardados. */
export const SAVED_MAX = 50;

/** Confere se parece um link do SoundCloud (o app confere de novo antes de tocar). */
export function soundCloudLink(raw: string): string | null {
  const text = raw.trim();
  // O compartilhar do celular manda "Ouça X no #SoundCloud https://..."; pega só o link.
  const found = text.match(/https:\/\/(?:www\.|m\.|on\.)?soundcloud\.com\/\S+/)?.[0] ?? text;
  try {
    const url = new URL(found);
    if (!/^(www\.|m\.|on\.)?soundcloud\.com$/.test(url.hostname) || url.protocol !== "https:") {
      return null;
    }
    if (url.hostname === "on.soundcloud.com") return url.href;
    return `https://soundcloud.com${url.pathname.replace(/\/+$/, "")}`;
  } catch {
    return null;
  }
}

/** Título e autor pelo oEmbed público do SoundCloud (sem chave). */
export async function lookup(
  url: string,
  fetcher: typeof fetch = fetch,
): Promise<{
  title: string;
  author: string;
  thumbnail: string | null;
  /** Endereço fixo na API (resolve também links curtos on.soundcloud.com). */
  apiUrl: string | null;
} | null> {
  try {
    const res = await fetcher(
      `https://soundcloud.com/oembed?format=json&url=${encodeURIComponent(url)}`,
    );
    if (!res.ok) return null;
    const data = (await res.json()) as {
      title?: string;
      author_name?: string;
      thumbnail_url?: string;
      html?: string;
    };
    if (!data.title) return null;
    return {
      title: data.title,
      author: data.author_name ?? "",
      thumbnail: data.thumbnail_url?.startsWith("https://i1.sndcdn.com/")
        ? data.thumbnail_url
        : null,
      apiUrl: apiUrlOf(data.html ?? ""),
    };
  } catch {
    return null;
  }
}

/** O endereço `api.soundcloud.com/...` que vem no iframe do oEmbed. */
export function apiUrlOf(html: string): string | null {
  const encoded = html.match(/[?&]url=(https%3A%2F%2Fapi\.soundcloud\.com%2F[^&"]+)/)?.[1];
  if (!encoded) return null;
  const url = decodeURIComponent(encoded);
  return /^https:\/\/api\.soundcloud\.com\/(tracks|playlists|users)\/\d+$/.test(url) ? url : null;
}
