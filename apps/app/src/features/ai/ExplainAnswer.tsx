import { type Card, visibleText } from "@estudarella/db";
import { Sparkles } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "../../components/ui";
import { AiError } from "./client";
import { ensureAiConsent } from "./consent";
import { aiReady, useAiSettings } from "./settings";
import { explainCard } from "./tasks";

/** "Explicar com IA" na revisão, depois de mostrar a resposta. Só aparece com a IA configurada. */
export function ExplainAnswer({ card }: { card: Card }) {
  const ready = useAiSettings((s) => aiReady(s));
  const [state, setState] = useState<
    | { kind: "idle" }
    | { kind: "loading" }
    | { kind: "done"; text: string }
    | { kind: "error"; text: string }
  >({ kind: "idle" });
  const controller = useRef<AbortController | null>(null);

  // Card novo: começa do zero (e cancela a explicação do anterior).
  // biome-ignore lint/correctness/useExhaustiveDependencies: reinicia ao trocar de card
  useEffect(() => {
    setState({ kind: "idle" });
    return () => controller.current?.abort();
  }, [card.id]);

  if (!ready) return null;

  if (state.kind === "idle") {
    return (
      <Button
        size="sm"
        variant="ghost"
        className="mx-auto mt-3"
        onClick={async () => {
          const { front, back } = visibleText(card);
          controller.current = new AbortController();
          try {
            await ensureAiConsent(
              "explicar-card",
              "Explicar com IA",
              "a frente e a resposta deste card",
            );
            setState({ kind: "loading" });
            const text = await explainCard(front, back, controller.current.signal);
            setState({ kind: "done", text });
          } catch (e) {
            if (e instanceof AiError && e.code === "aborted") return setState({ kind: "idle" });
            setState({ kind: "error", text: (e as Error).message });
          }
        }}
      >
        <Sparkles size={16} aria-hidden />
        Explicar com IA
      </Button>
    );
  }

  return (
    <section
      aria-label="Explicação da IA"
      aria-live="polite"
      className="mt-4 rounded-xl border border-line bg-bg p-4 text-sm leading-relaxed"
    >
      {state.kind === "loading" && <p className="text-muted">Pensando na explicação…</p>}
      {state.kind === "done" && <p className="whitespace-pre-wrap">{state.text}</p>}
      {state.kind === "error" && <p className="text-danger">{state.text}</p>}
      {state.kind !== "loading" && (
        <p className="mt-2 text-xs text-muted">Explicação da IA: confira com o seu material.</p>
      )}
    </section>
  );
}
