import type { Rating } from "@estudarella/core";
import { useMemo } from "react";
import { useMascotStore } from "../../stores/mascot";
import { MascotAvatar } from "./MascotAvatar";
import { MascotSays } from "./MascotSpeech";
import { examResultMessage, examTimeMessage, sessionMessage } from "./messages";
import { useMascot } from "./useMascot";

/** Mascote pequeno no topo da revisão, reagindo à última resposta. */
export function StudyBuddy({ last }: { last: Rating | null }) {
  const active = useMascot();
  if (!active) return null;
  const mood = last === null ? "idle" : last === 1 ? "thinking" : last >= 3 ? "happy" : "idle";
  return (
    <span data-testid="study-buddy" data-mood={mood}>
      <MascotAvatar
        definition={active.mascot.definition}
        color={active.color}
        size={40}
        mood={mood}
        label=""
      />
    </span>
  );
}

/** Comemoração no fim da sessão, com o tom ajustado ao desempenho. */
export function SessionCelebration({ again, total }: { again: number; total: number }) {
  const active = useMascot();
  const celebrate = useMascotStore((s) => s.celebrate);
  const persona = active?.persona;
  const message = useMemo(
    () => (persona ? sessionMessage({ again, total }, persona) : undefined),
    [persona, again, total],
  );
  if (!active || !message || !celebrate || total === 0) return null;
  return (
    <div className="mb-6">
      <MascotSays active={active} message={message} size={80} />
    </div>
  );
}

/** Reação do mascote à nota da prova. */
export function ExamCelebration({ percent, pending }: { percent: number; pending: number }) {
  const active = useMascot();
  const celebrate = useMascotStore((s) => s.celebrate);
  const persona = active?.persona;
  const message = useMemo(
    () => (persona ? examResultMessage({ percent, pending }, persona) : undefined),
    [persona, percent, pending],
  );
  if (!active || !message || !celebrate) return null;
  return (
    <div className="mb-4">
      <MascotSays active={active} message={message} size={72} />
    </div>
  );
}

/** Aviso de tempo da prova, com o mascote (ou só o texto, sem mascote). */
export function ExamTimeWarning({ msLeft }: { msLeft: number }) {
  const active = useMascot();
  const message = useMemo(() => examTimeMessage(msLeft), [msLeft]);
  if (!active) {
    return (
      <p role="alert" className="rounded-xl border border-line bg-surface p-3 text-sm">
        {message.text}
      </p>
    );
  }
  return (
    <div role="alert" className="rounded-xl border border-line bg-surface p-3">
      <MascotSays active={active} message={message} size={48} />
    </div>
  );
}
