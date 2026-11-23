import type { PlayerState } from "@estudarella/plugin-api";
import { create } from "zustand";

/**
 * Player do app (barra embaixo, continua tocando ao trocar de tela). Quem toca é o player
 * oficial do SoundCloud, num iframe da barra; esta loja guarda o que se sabe dele e repassa os
 * comandos.
 */

export interface Track {
  title: string;
  artist: string;
  url: string | null;
  artwork: string | null;
}

type Send = (method: string, value?: unknown) => void;
let sendToWidget: Send | null = null;

/** O iframe do player se registra aqui quando fica pronto. */
export function connectWidget(send: Send | null) {
  sendToWidget = send;
}

interface Store {
  source: { url: string; title: string | null; pluginId: string | null } | null;
  playing: boolean;
  track: Track | null;
  error: string | null;
  expanded: boolean;
  play: (source: { url: string; title?: string | null; pluginId?: string | null }) => void;
  control: (action: "play" | "pause" | "toggle" | "next" | "prev" | "stop") => void;
  set: (patch: Partial<Pick<Store, "playing" | "track" | "error" | "expanded">>) => void;
}

export const usePlayer = create<Store>((set) => ({
  source: null,
  playing: false,
  track: null,
  error: null,
  expanded: false,
  play: (source) =>
    set({
      source: { url: source.url, title: source.title ?? null, pluginId: source.pluginId ?? null },
      playing: false,
      track: null,
      error: null,
    }),
  control: (action) => {
    if (action === "stop") {
      connectWidget(null);
      set({ source: null, playing: false, track: null, error: null, expanded: false });
      return;
    }
    sendToWidget?.(action);
  },
  set: (patch) => set(patch),
}));

/** Estado visto pelos plugins. */
export function playerState(): PlayerState {
  const { source, playing, track, error } = usePlayer.getState();
  return {
    source,
    playing,
    track: track ? { title: track.title, artist: track.artist, url: track.url } : null,
    error,
  };
}
