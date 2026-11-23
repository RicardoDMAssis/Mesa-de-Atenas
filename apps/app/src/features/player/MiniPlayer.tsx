import { Browser } from "@capacitor/browser";
import { Capacitor } from "@capacitor/core";
import { ChevronDown, ChevronUp, Music, Pause, Play, SkipBack, SkipForward, X } from "lucide-react";
import { useEffect, useRef } from "react";
import { parseWidgetMessage, trackOf, WIDGET_EVENTS, WIDGET_ORIGIN, widgetSrc } from "./soundcloud";
import { connectWidget, usePlayer } from "./store";

function openExternal(url: string) {
  if (Capacitor.isNativePlatform()) void Browser.open({ url });
  else window.open(url, "_blank", "noopener");
}

const iconButton =
  "grid size-10 shrink-0 place-items-center rounded-full text-fg hover:bg-bg focus-visible:outline-2 focus-visible:outline-accent";

/**
 * Barra do player, entre o conteúdo e a barra de navegação. O player oficial do SoundCloud fica
 * montado aqui o tempo todo (escondido ou aberto), por isso a música não para ao trocar de tela.
 */
export function MiniPlayer() {
  const { source, playing, track, error, expanded, control, set } = usePlayer();
  const frame = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    if (!source) return;
    const send = (method: string, value: unknown = null) =>
      frame.current?.contentWindow?.postMessage(JSON.stringify({ method, value }), WIDGET_ORIGIN);

    const onMessage = (e: MessageEvent) => {
      if (e.origin !== WIDGET_ORIGIN || e.source !== frame.current?.contentWindow) return;
      const msg = parseWidgetMessage(e.data);
      if (!msg) return;
      switch (msg.method) {
        case "ready":
          for (const event of WIDGET_EVENTS) send("addEventListener", event);
          connectWidget(send);
          send("getCurrentSound");
          // No celular, o player oficial ignora auto_play; o usuário já pediu para tocar.
          send("play");
          break;
        case "play":
          set({ playing: true, error: null });
          send("getCurrentSound");
          break;
        case "pause":
        case "finish":
          set({ playing: false });
          break;
        case "error":
          set({ playing: false, error: "Não foi possível tocar. Confira o link ou a internet." });
          break;
        case "getCurrentSound": {
          const current = trackOf(msg.value);
          if (current) set({ track: current });
          break;
        }
      }
    };
    window.addEventListener("message", onMessage);
    return () => {
      window.removeEventListener("message", onMessage);
      connectWidget(null);
    };
  }, [source, set]);

  if (!source) return null;
  const title = track?.title ?? source.title ?? "Carregando…";

  return (
    <section
      aria-label="Player de música"
      className="shrink-0 border-t border-line bg-surface"
      data-testid="mini-player"
    >
      {/* Aberto: o player oficial, com capa, lista e créditos. Fechado: fica montado, sem altura. */}
      <div className={expanded ? "px-3 pt-3" : "h-0 overflow-hidden"}>
        <iframe
          ref={frame}
          key={source.url}
          title="Player do SoundCloud"
          src={widgetSrc(source.url)}
          allow="autoplay; encrypted-media"
          className="h-[166px] w-full rounded-lg border-0"
        />
      </div>
      <div className="mx-auto flex max-w-3xl items-center gap-2 px-3 py-1.5">
        <div className="grid size-10 shrink-0 place-items-center overflow-hidden rounded-md bg-bg text-muted">
          {track?.artwork ? (
            <img src={track.artwork} alt="" className="size-full object-cover" />
          ) : (
            <Music size={18} aria-hidden />
          )}
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium" title={title}>
            {title}
          </p>
          <p className="truncate text-xs text-muted">
            {error ? (
              <span className="text-danger">{error}</span>
            ) : (
              <>
                {track?.artist ? `${track.artist} · ` : ""}
                <button
                  type="button"
                  className="underline-offset-2 hover:underline"
                  onClick={() => openExternal(track?.url ?? source.url)}
                >
                  SoundCloud
                </button>
              </>
            )}
          </p>
        </div>
        <button
          type="button"
          className={`${iconButton} max-sm:hidden`}
          aria-label="Anterior"
          onClick={() => control("prev")}
        >
          <SkipBack size={18} aria-hidden />
        </button>
        <button
          type="button"
          className={`${iconButton} bg-accent text-accent-fg hover:bg-accent`}
          aria-label={playing ? "Pausar" : "Tocar"}
          onClick={() => control("toggle")}
        >
          {playing ? <Pause size={18} aria-hidden /> : <Play size={18} aria-hidden />}
        </button>
        <button
          type="button"
          className={iconButton}
          aria-label="Próxima"
          onClick={() => control("next")}
        >
          <SkipForward size={18} aria-hidden />
        </button>
        <button
          type="button"
          className={iconButton}
          aria-label={expanded ? "Esconder o player" : "Mostrar o player"}
          aria-expanded={expanded}
          onClick={() => set({ expanded: !expanded })}
        >
          {expanded ? <ChevronDown size={18} aria-hidden /> : <ChevronUp size={18} aria-hidden />}
        </button>
        <button
          type="button"
          className={iconButton}
          aria-label="Fechar o player"
          onClick={() => control("stop")}
        >
          <X size={18} aria-hidden />
        </button>
      </div>
    </section>
  );
}
