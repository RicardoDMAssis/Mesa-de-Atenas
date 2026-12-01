import { crossedWarning, formatClock, remainingMs } from "@estudarella/core";
import { saveAnswer, setAttemptProgress } from "@estudarella/db";
import { ArrowLeft, ArrowRight, Clock, Flag } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { useToast } from "../../components/Toast";
import { Button, Dialog, DialogActions, Textarea } from "../../components/ui";
import { useDatabase } from "../../data/DatabaseProvider";
import { ExamTimeWarning } from "../mascot/StudyMascot";
import { type LoadedAttempt, orderedOptions, submitAttempt } from "./attempts";
import { letter } from "./QuestionEditor";
import { plural, QuestionPrompt } from "./QuestionView";

type Draft = { optionId: string | null; text: string };

/** Espera antes de gravar o texto da dissertativa (grava antes ao esconder o app ou sair). */
const TEXT_DELAY = 600;

/**
 * Fazer a prova: uma questão por vez, tudo gravado na hora, tempo calculado do prazo salvo
 * (continua certo depois de o app ficar em segundo plano) e entrega automática ao acabar.
 * O estado local nasce da tentativa só ao abrir; depois é a tela que manda.
 */
export function TakeExam({ loaded }: { loaded: LoadedAttempt }) {
  const { db } = useDatabase();
  const { attempt, questions, exam } = loaded;
  const [index, setIndex] = useState(() =>
    Math.min(Math.max(0, attempt.currentIndex), Math.max(0, questions.length - 1)),
  );
  const [flagged, setFlagged] = useState<string[]>(attempt.flagged);
  const [drafts, setDrafts] = useState<Map<string, Draft>>(
    () =>
      new Map(
        [...loaded.answers.values()].map((a) => [
          a.questionId,
          { optionId: a.optionId, text: a.text ?? "" },
        ]),
      ),
  );
  const [now, setNow] = useState(Date.now());
  const [warning, setWarning] = useState<number | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [showClock, setShowClock] = useState(true);
  const submitting = useRef(false);
  const pending = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const lastLeft = useRef<number | null>(remainingMs(attempt.deadline, Date.now()));

  const question = questions[index];
  const left = remainingMs(attempt.deadline, now);

  const flush = useCallback(() => {
    for (const [questionId, timer] of pending.current) {
      clearTimeout(timer);
      const d = drafts.get(questionId);
      if (d) void saveAnswer(db, attempt.id, questionId, { text: d.text });
    }
    pending.current.clear();
  }, [db, attempt.id, drafts]);

  // Grava o que falta ao esconder o app (Android pode encerrá-lo em segundo plano) e ao sair.
  const flushRef = useRef(flush);
  flushRef.current = flush;
  useEffect(() => {
    const onHide = () => document.visibilityState === "hidden" && flushRef.current();
    document.addEventListener("visibilitychange", onHide);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      flushRef.current();
    };
  }, []);

  const submit = useCallback(
    async (reason: "user" | "time") => {
      if (submitting.current) return;
      submitting.current = true;
      flushRef.current();
      await submitAttempt(db, attempt.id);
      if (reason === "time") useToast.getState().show("O tempo acabou: a prova foi entregue.");
    },
    [db, attempt.id],
  );

  // Relógio: sempre a partir do prazo salvo, não de um contador.
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    if (left === null) return;
    const crossed = crossedWarning(lastLeft.current, left);
    lastLeft.current = left;
    if (crossed !== null) setWarning(crossed);
    if (left === 0) void submit("time");
  }, [left, submit]);
  useEffect(() => {
    if (warning === null) return;
    const t = setTimeout(() => setWarning(null), 10_000);
    return () => clearTimeout(t);
  }, [warning]);

  const go = useCallback(
    (next: number) => {
      const i = Math.min(Math.max(0, next), questions.length - 1);
      setIndex(i);
      void setAttemptProgress(db, attempt.id, { currentIndex: i });
      window.scrollTo({ top: 0 });
    },
    [db, attempt.id, questions.length],
  );

  const choose = useCallback(
    (questionId: string, optionId: string | null) => {
      setDrafts((m) => new Map(m).set(questionId, { optionId, text: "" }));
      void saveAnswer(db, attempt.id, questionId, { optionId });
    },
    [db, attempt.id],
  );

  const write = (questionId: string, text: string) => {
    setDrafts((m) => new Map(m).set(questionId, { optionId: null, text }));
    const timers = pending.current;
    const previous = timers.get(questionId);
    if (previous) clearTimeout(previous);
    timers.set(
      questionId,
      setTimeout(() => {
        timers.delete(questionId);
        void saveAnswer(db, attempt.id, questionId, { text });
      }, TEXT_DELAY),
    );
  };

  const toggleFlag = (questionId: string) => {
    const next = flagged.includes(questionId)
      ? flagged.filter((f) => f !== questionId)
      : [...flagged, questionId];
    setFlagged(next);
    void setAttemptProgress(db, attempt.id, { flagged: next });
  };

  // Atalhos (computador): 1–6 marcam a alternativa; ← e → trocam de questão.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLElement && e.target.closest("input, textarea, [role=dialog]"))
        return;
      if (!question) return;
      if (e.key === "ArrowRight") go(index + 1);
      else if (e.key === "ArrowLeft") go(index - 1);
      else if (question.type === "multiple" && /^[1-6]$/.test(e.key)) {
        const option = orderedOptions(attempt, question)[Number(e.key) - 1];
        if (option) choose(question.id, option.id);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [question, index, go, choose, attempt]);

  if (!question) return null;
  const draft = drafts.get(question.id);
  const answered = (id: string) => {
    const d = drafts.get(id);
    return Boolean(d?.optionId || d?.text.trim());
  };
  const blank = questions.filter((q) => !answered(q.id)).length;
  const isLast = index === questions.length - 1;
  const elapsed = now - attempt.startedAt;

  return (
    <div className="flex min-h-[calc(100dvh-10rem)] flex-col">
      <div className="mb-3 flex items-center justify-between gap-2">
        <Link
          to={`/provas/${attempt.examId}`}
          className="inline-flex min-h-9 items-center gap-1.5 text-sm text-muted hover:text-fg"
          title={left !== null ? "O tempo continua correndo" : "Você continua de onde parou"}
        >
          <ArrowLeft size={16} aria-hidden />
          Sair e continuar depois
        </Link>
        {left !== null ? (
          <span
            role="timer"
            aria-label="Tempo restante"
            data-testid="exam-timer"
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-sm font-semibold tabular-nums ${
              left <= 60_000 ? "bg-danger text-surface" : "bg-accent-soft text-accent"
            }`}
          >
            <Clock size={16} aria-hidden />
            {formatClock(left)}
          </span>
        ) : (
          <button
            type="button"
            onClick={() => setShowClock((s) => !s)}
            className="inline-flex min-h-9 items-center gap-1.5 rounded-full px-3 text-sm text-muted tabular-nums hover:bg-bg"
            aria-label={showClock ? "Esconder o tempo gasto" : "Mostrar o tempo gasto"}
          >
            <Clock size={16} aria-hidden />
            {showClock ? formatClock(elapsed) : "tempo"}
          </button>
        )}
      </div>

      <h1 className="truncate text-lg font-semibold">{exam?.title ?? "Prova"}</h1>
      <p className="mb-3 text-sm text-muted" data-testid="exam-position">
        Questão {index + 1} de {questions.length}
        {question.points !== 1 && ` · peso ${question.points.toLocaleString("pt-BR")}`}
      </p>

      {warning !== null && left !== null && (
        <div className="mb-3">
          <ExamTimeWarning msLeft={warning} />
        </div>
      )}

      <section
        aria-label={`Questão ${index + 1}`}
        className="flex-1 rounded-2xl border border-line bg-surface p-5"
      >
        <QuestionPrompt question={question} />
        {question.type === "multiple" ? (
          <div role="radiogroup" aria-label="Alternativas" className="mt-5 grid gap-2">
            {orderedOptions(attempt, question).map((o, i) => {
              const selected = draft?.optionId === o.id;
              return (
                // biome-ignore lint/a11y/useSemanticElements: alternativa grande para toque, com papel de rádio
                <button
                  key={o.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => choose(question.id, selected ? null : o.id)}
                  className={`flex min-h-12 items-start gap-3 rounded-xl border-2 p-3 text-left text-sm ${
                    selected ? "border-accent bg-accent-soft" : "border-line hover:bg-bg"
                  }`}
                >
                  <span
                    className={`flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${
                      selected ? "bg-accent text-accent-fg" : "bg-bg text-muted"
                    }`}
                  >
                    {letter(i)}
                  </span>
                  <span className="pt-0.5">{o.text}</span>
                </button>
              );
            })}
          </div>
        ) : (
          <Textarea
            className="mt-5"
            rows={7}
            aria-label="Sua resposta"
            placeholder="Escreva a sua resposta…"
            value={draft?.text ?? ""}
            maxLength={10_000}
            onChange={(e) => write(question.id, e.target.value)}
          />
        )}
      </section>

      <nav aria-label="Ir para a questão" className="mt-4 flex flex-wrap gap-1.5">
        {questions.map((q, i) => {
          const isFlagged = flagged.includes(q.id);
          return (
            <button
              key={q.id}
              type="button"
              onClick={() => go(i)}
              aria-current={i === index ? "step" : undefined}
              aria-label={`Questão ${i + 1}${answered(q.id) ? ", respondida" : ", em branco"}${
                isFlagged ? ", marcada para rever" : ""
              }`}
              className={`relative size-9 rounded-lg text-sm font-medium tabular-nums ${
                i === index
                  ? "bg-accent text-accent-fg"
                  : answered(q.id)
                    ? "bg-accent-soft text-accent"
                    : "border border-line text-muted"
              }`}
            >
              {i + 1}
              {isFlagged && (
                <span className="absolute -right-1 -top-1 size-2.5 rounded-full bg-[#e08a1e]" />
              )}
            </button>
          );
        })}
      </nav>

      <div className="sticky bottom-0 mt-4 grid grid-cols-[auto_1fr_auto] items-center gap-2 bg-bg pt-3 pb-2">
        <Button onClick={() => go(index - 1)} disabled={index === 0} aria-label="Questão anterior">
          <ArrowLeft size={18} aria-hidden />
        </Button>
        <Button
          variant="ghost"
          onClick={() => toggleFlag(question.id)}
          aria-pressed={flagged.includes(question.id)}
        >
          <Flag
            size={16}
            aria-hidden
            className={flagged.includes(question.id) ? "fill-[#e08a1e] text-[#e08a1e]" : ""}
          />
          {flagged.includes(question.id) ? "Marcada" : "Rever depois"}
        </Button>
        {isLast ? (
          <Button variant="primary" onClick={() => setConfirming(true)}>
            Entregar
          </Button>
        ) : (
          <Button variant="primary" onClick={() => go(index + 1)} aria-label="Próxima questão">
            <ArrowRight size={18} aria-hidden />
          </Button>
        )}
      </div>
      {!isLast && (
        <Button variant="ghost" size="sm" className="mx-auto" onClick={() => setConfirming(true)}>
          Entregar agora
        </Button>
      )}
      <p className="mt-1 hidden text-center text-xs text-muted md:block">
        Atalhos: 1 a 6 marcam a alternativa · ← → trocam de questão
      </p>

      <Dialog
        open={confirming}
        onClose={() => setConfirming(false)}
        title="Entregar a prova?"
        description={
          blank === 0 && flagged.length === 0
            ? "Todas as questões estão respondidas."
            : [
                blank > 0 ? `${plural(blank, "questão em branco", "questões em branco")}` : null,
                flagged.length > 0
                  ? `${plural(flagged.length, "marcada", "marcadas")} para rever`
                  : null,
              ]
                .filter(Boolean)
                .join(" e ")
                .concat(". Depois de entregar, não dá para mudar as respostas.")
        }
      >
        {blank > 0 && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setConfirming(false);
              go(questions.findIndex((q) => !answered(q.id)));
            }}
          >
            Ir para a primeira em branco
          </Button>
        )}
        <DialogActions>
          <Button onClick={() => setConfirming(false)}>Continuar a prova</Button>
          <Button
            variant="primary"
            onClick={() => {
              setConfirming(false);
              void submit("user");
            }}
          >
            Entregar
          </Button>
        </DialogActions>
      </Dialog>
    </div>
  );
}
