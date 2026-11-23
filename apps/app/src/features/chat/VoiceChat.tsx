import { Keyboard, Mic, Pause, Send } from "lucide-react";
import type { AvatarMotion } from "open-bot-avatar";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "../../components/ui";
import { plainOf } from "../ai/markdown";
import { MascotAvatar } from "../mascot/MascotAvatar";
import { useMascot } from "../mascot/useMascot";
import { type Listening, listen, speak, stopSpeaking, VoiceError } from "../voice/voice";
import { useChat } from "./store";

/*
 * Conversa por voz, sem as mãos: o mascote ouve, responde em voz alta e volta a ouvir, até a
 * pessoa pausar, ficar em silêncio duas vezes seguidas ou dizer "tchau". As falas ficam
 * guardadas na conversa, como as escritas.
 */

type Phase = "listening" | "thinking" | "speaking" | "paused";

/** Frases que encerram a conversa por voz. */
const GOODBYE = /^(tchau|até mais|até logo|encerrar( a)? conversa|pode parar|chega por hoje)\b/i;

export function VoiceChat({ name }: { name: string }) {
  const active = useMascot();
  const [phase, setPhase] = useState<Phase>("listening");
  const [heard, setHeard] = useState("");
  const [answer, setAnswer] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const run = useRef(0);
  const listening = useRef<Listening | null>(null);

  /** Interrompe tudo o que estiver acontecendo (ouvir, pensar, falar). */
  const halt = useCallback(() => {
    run.current++;
    listening.current?.cancel();
    listening.current = null;
    void stopSpeaking();
    if (useChat.getState().streaming) useChat.getState().stop();
  }, []);

  const close = useCallback(() => {
    halt();
    useChat.getState().set({ voice: false });
  }, [halt]);

  const turn = useCallback(
    async (token: number, silences: number): Promise<void> => {
      if (token !== run.current) return;
      setPhase("listening");
      setHeard("");
      let text = "";
      try {
        const session = await listen(setHeard);
        if (token !== run.current) {
          session.cancel();
          return;
        }
        listening.current = session;
        text = (await session.done).trim();
      } catch (e) {
        if (token !== run.current) return;
        setNotice(e instanceof VoiceError ? e.message : "Não deu para usar o microfone.");
        setPhase("paused");
        return;
      }
      listening.current = null;
      if (token !== run.current) return;

      if (!text) {
        if (silences >= 1) {
          setNotice("Pausei porque não ouvi nada. Toque em Falar para continuar.");
          setPhase("paused");
          return;
        }
        return turn(token, silences + 1);
      }
      if (GOODBYE.test(text)) {
        close();
        return;
      }

      setPhase("thinking");
      const reply = await useChat.getState().send(text, name, { spoken: true, silent: true });
      if (token !== run.current) return;
      if (!reply) {
        setNotice(useChat.getState().error ?? "Não consegui responder. Tente de novo.");
        setPhase("paused");
        return;
      }
      setAnswer(reply.text);
      setPhase("speaking");
      await speak(reply.id, reply.text);
      return turn(token, 0);
    },
    [name, close],
  );

  const start = useCallback(() => {
    halt();
    setNotice(null);
    void turn(run.current, 0);
  }, [halt, turn]);

  const pause = () => {
    halt();
    setPhase("paused");
  };

  // Começa ouvindo ao abrir; ao sair (fechar o painel, trocar de tela), para tudo.
  // biome-ignore lint/correctness/useExhaustiveDependencies: só ao montar
  useEffect(() => {
    start();
    return halt;
  }, []);

  const mood: AvatarMotion =
    phase === "thinking" ? "thinking" : phase === "speaking" ? "happy" : "idle";
  const caption = {
    listening: heard || "Pode falar…",
    thinking: heard,
    speaking: plainOf(answer),
    paused: notice ?? "Conversa pausada.",
  }[phase];
  const status = {
    listening: "Ouvindo",
    thinking: `${name} está pensando…`,
    speaking: `${name} está falando`,
    paused: "Pausado",
  }[phase];

  return (
    <div
      className="flex flex-1 flex-col items-center justify-center gap-5 overflow-y-auto px-5 py-6 text-center"
      data-testid="voice-chat"
      data-phase={phase}
    >
      <div className="relative grid place-items-center">
        {(phase === "listening" || phase === "speaking") && (
          <span
            aria-hidden
            className={`absolute inset-[-14px] rounded-full ${
              phase === "listening" ? "animate-ping bg-accent-soft" : "animate-pulse bg-accent-soft"
            }`}
          />
        )}
        {active && (
          <MascotAvatar
            definition={active.mascot.definition}
            color={active.color}
            size={132}
            mood={mood}
            label={name}
          />
        )}
      </div>

      <p className="text-sm font-medium" role="status">
        {status}
      </p>
      <p
        className={`line-clamp-6 max-w-sm text-sm ${phase === "paused" && notice ? "text-danger" : "text-muted"}`}
        data-testid="voice-caption"
      >
        {phase === "thinking" && heard ? `“${heard}”` : caption}
      </p>

      <div className="flex flex-wrap justify-center gap-2">
        {phase === "listening" && (
          <>
            <Button variant="primary" onClick={() => void listening.current?.stop()}>
              <Send size={16} aria-hidden />
              Enviar agora
            </Button>
            <Button onClick={pause}>
              <Pause size={16} aria-hidden />
              Pausar
            </Button>
          </>
        )}
        {(phase === "speaking" || phase === "thinking") && (
          <Button variant="primary" onClick={start}>
            <Mic size={16} aria-hidden />
            Interromper e falar
          </Button>
        )}
        {phase === "paused" && (
          <Button variant="primary" onClick={start}>
            <Mic size={16} aria-hidden />
            Falar
          </Button>
        )}
        <Button variant="ghost" onClick={close}>
          <Keyboard size={16} aria-hidden />
          Voltar a escrever
        </Button>
      </div>
      <p className="text-xs text-muted">Diga “tchau” para encerrar.</p>
    </div>
  );
}
