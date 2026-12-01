import { answerFraction, isAnswered, missedQuestionIds } from "@estudarella/core";
import { deleteAttempt, type ExamQuestion, gradeAnswer } from "@estudarella/db";
import { ArrowLeft, Check, Sparkles, X } from "lucide-react";
import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router";
import { useToast } from "../../components/Toast";
import { Button, ConfirmDialog, Menu } from "../../components/ui";
import { useDatabase } from "../../data/DatabaseProvider";
import { usePluginRequest } from "../../plugin-host/stores";
import { AiError } from "../ai/client";
import { ensureAiConsent } from "../ai/consent";
import { aiReady, useAiSettings } from "../ai/settings";
import { gradeEssay } from "../ai/tasks";
import { ExamCelebration } from "../mascot/StudyMascot";
import {
  cardsFromMissed,
  formatGrade,
  type LoadedAttempt,
  orderedOptions,
  refreshScore,
  scoreOf,
  startAttempt,
  toAnswerLike,
  toQuestionLike,
} from "./attempts";
import { letter } from "./QuestionEditor";
import { plural, QuestionPrompt, typeLabel } from "./QuestionView";

type Status = "correct" | "partial" | "wrong" | "blank" | "pending";

const STATUS: Record<Status, { label: string; className: string }> = {
  correct: { label: "Certa", className: "bg-ok/15 text-ok" },
  partial: { label: "Parcial", className: "bg-accent-soft text-accent" },
  wrong: { label: "Errada", className: "bg-danger/15 text-danger" },
  blank: { label: "Em branco", className: "bg-bg text-muted" },
  pending: { label: "A corrigir", className: "bg-accent text-accent-fg" },
};

const GRADES = [
  { fraction: 1, label: "Certo" },
  { fraction: 0.5, label: "Parcial" },
  { fraction: 0, label: "Errado" },
] as const;

const minutes = (ms: number) => {
  const m = Math.max(1, Math.round(ms / 60_000));
  return m >= 60 ? `${Math.floor(m / 60)}h${String(m % 60).padStart(2, "0")}` : `${m} min`;
};

/** Resultado da tentativa: nota, revisão das questões, correção das dissertativas e próximos passos. */
export function ExamResult({ loaded }: { loaded: LoadedAttempt }) {
  const { db } = useDatabase();
  const navigate = useNavigate();
  const aiOn = useAiSettings((s) => aiReady(s));
  const { attempt, questions, answers, exam } = loaded;
  const [filter, setFilter] = useState<"all" | "missed">("all");
  const [grading, setGrading] = useState<Set<string>>(new Set());
  const [errors, setErrors] = useState<Map<string, string>>(new Map());
  const [removing, setRemoving] = useState(false);

  const score = useMemo(() => scoreOf(loaded), [loaded]);
  const missed = useMemo(
    () => missedQuestionIds(questions.map(toQuestionLike), [...answers.values()].map(toAnswerLike)),
    [questions, answers],
  );

  const statusOf = (q: ExamQuestion): Status => {
    const a = answers.get(q.id);
    const like = a && toAnswerLike(a);
    if (!isAnswered(like)) return "blank";
    const f = answerFraction(toQuestionLike(q), like);
    if (f === null) return "pending";
    return f >= 1 ? "correct" : f > 0 ? "partial" : "wrong";
  };

  const pendingEssays = questions.filter((q) => statusOf(q) === "pending");

  const grade = async (q: ExamQuestion, fraction: number) => {
    await gradeAnswer(db, attempt.id, q.id, { fraction, gradedBy: "self" });
    await refreshScore(db, attempt.id);
  };

  const gradeWithAi = async (list: ExamQuestion[]) => {
    try {
      await ensureAiConsent(
        "corrigir-dissertativa",
        "Corrigir com IA",
        "o enunciado, a resposta esperada e a sua resposta",
      );
    } catch (e) {
      if (!(e instanceof AiError && e.code === "aborted")) {
        useToast.getState().show(e instanceof Error ? e.message : "IA indisponível.");
      }
      return;
    }
    for (const q of list) {
      const answer = answers.get(q.id)?.text?.trim();
      if (!answer) continue;
      setGrading((s) => new Set(s).add(q.id));
      try {
        const result = await gradeEssay({
          prompt: q.prompt,
          expected: q.expectedAnswer ?? "",
          answer,
        });
        const feedback = [result.comment, result.missing && `Faltou: ${result.missing}`]
          .filter(Boolean)
          .join("\n");
        await gradeAnswer(db, attempt.id, q.id, {
          fraction: result.fraction,
          gradedBy: "ai",
          feedback,
        });
        await refreshScore(db, attempt.id);
        setErrors((m) => {
          const next = new Map(m);
          next.delete(q.id);
          return next;
        });
      } catch (e) {
        setErrors((m) =>
          new Map(m).set(q.id, e instanceof Error ? e.message : "Não deu para corrigir."),
        );
      } finally {
        setGrading((s) => {
          const next = new Set(s);
          next.delete(q.id);
          return next;
        });
      }
    }
  };

  const retake = async (only?: string[]) => {
    try {
      const id = await startAttempt(db, attempt.examId, only ? { onlyQuestionIds: only } : {});
      navigate(`/provas/tentativas/${id}`);
    } catch (e) {
      useToast.getState().show(e instanceof Error ? e.message : "Não deu para recomeçar.");
    }
  };

  const createCards = async () => {
    const items = cardsFromMissed(loaded);
    if (items.length === 0) return;
    const ids = await usePluginRequest.getState().ask({
      kind: "batch",
      pluginId: null,
      pluginName: "Provas",
      items,
      deckName: exam?.title ? `Erros: ${exam.title}` : "Erros da prova",
    });
    if (ids.length)
      useToast.getState().show(`${plural(ids.length, "card criado", "cards criados")}.`);
  };

  const shown = filter === "all" ? questions : questions.filter((q) => missed.includes(q.id));
  const elapsed = (attempt.finishedAt ?? attempt.startedAt) - attempt.startedAt;

  return (
    <>
      <div className="mb-4 flex items-center justify-between gap-2">
        <Link
          to={`/provas/${attempt.examId}`}
          className="inline-flex min-h-9 items-center gap-1.5 text-sm text-muted hover:text-fg"
        >
          <ArrowLeft size={16} aria-hidden />
          {exam?.title ?? "Prova"}
        </Link>
        <Menu
          label="Ações do resultado"
          items={[
            { label: "Excluir esta tentativa", danger: true, onSelect: () => setRemoving(true) },
          ]}
        />
      </div>

      <ExamCelebration percent={score.percent} pending={score.pending} />

      <section
        aria-label="Nota"
        className="mb-4 rounded-2xl border border-line bg-surface p-5 text-center"
        data-testid="exam-score"
      >
        <p className="text-sm text-muted">{score.pending > 0 ? "Nota parcial" : "Nota"}</p>
        <p className="text-5xl font-semibold tabular-nums" data-testid="exam-grade">
          {formatGrade(score.grade)}
          <span className="text-xl text-muted">/10</span>
        </p>
        <p className="mt-1 text-sm text-muted">
          {formatGrade(score.score)} de {formatGrade(score.maxScore)} pontos ·{" "}
          {Math.round(score.percent * 100)}% · {minutes(elapsed)}
        </p>
        <ul className="mt-3 flex flex-wrap justify-center gap-1.5 text-xs">
          {(
            [
              ["correct", score.correct],
              ["partial", score.partial],
              ["wrong", score.wrong],
              ["blank", score.blank],
              ["pending", score.pending],
            ] as const
          )
            .filter(([, n]) => n > 0)
            .map(([status, n]) => (
              <li key={status} className={`rounded-full px-2.5 py-1 ${STATUS[status].className}`}>
                {n} {STATUS[status].label.toLowerCase()}
                {n > 1 && status !== "blank" && status !== "pending" ? "s" : ""}
              </li>
            ))}
        </ul>
      </section>

      {pendingEssays.length > 0 && (
        <div className="mb-4 rounded-xl border border-accent bg-accent-soft p-4 text-sm">
          <p className="font-medium text-accent">
            {plural(
              pendingEssays.length,
              "dissertativa para corrigir",
              "dissertativas para corrigir",
            )}
          </p>
          <p className="mt-1 text-muted">
            Compare a sua resposta com a esperada e marque Certo, Parcial ou Errado
            {aiOn ? ", ou peça para a IA sugerir a nota." : "."}
          </p>
          {aiOn && (
            <Button
              size="sm"
              className="mt-3"
              disabled={grading.size > 0}
              onClick={() => void gradeWithAi(pendingEssays)}
            >
              <Sparkles size={16} aria-hidden />
              Corrigir todas com IA
            </Button>
          )}
        </div>
      )}

      <div className="mb-6 flex flex-wrap gap-2">
        {missed.length > 0 && (
          <Button variant="primary" onClick={() => void createCards()}>
            Criar cards dos erros
          </Button>
        )}
        {missed.length > 0 && (
          <Button onClick={() => void retake(missed)}>Refazer só as que errei</Button>
        )}
        <Button onClick={() => void retake()}>Refazer a prova</Button>
      </div>

      <div role="tablist" aria-label="Mostrar" className="mb-3 flex gap-1">
        {(
          [
            ["all", `Todas (${questions.length})`],
            ["missed", `Erros (${missed.length})`],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={filter === value}
            onClick={() => setFilter(value)}
            className={`min-h-9 rounded-lg px-3 text-sm font-medium ${
              filter === value ? "bg-accent-soft text-accent" : "text-muted hover:bg-bg"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <ol className="grid gap-3" aria-label="Correção">
        {shown.map((q) => {
          const i = questions.indexOf(q);
          const a = answers.get(q.id);
          const status = statusOf(q);
          return (
            <li
              key={q.id}
              className="rounded-2xl border border-line bg-surface p-4"
              data-testid="result-question"
              data-status={status}
            >
              <div className="mb-2 flex items-center justify-between gap-2">
                <p className="text-xs text-muted">
                  {i + 1}. {typeLabel(q.type)}
                  {q.points !== 1 && ` · peso ${formatGrade(q.points)}`}
                </p>
                <span
                  className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${STATUS[status].className}`}
                >
                  {STATUS[status].label}
                </span>
              </div>
              <QuestionPrompt question={q} />

              {q.type === "multiple" ? (
                <ul className="mt-3 grid gap-1.5">
                  {orderedOptions(attempt, q).map((o, n) => {
                    const chosen = a?.optionId === o.id;
                    const right = q.correctOptionId === o.id;
                    return (
                      <li
                        key={o.id}
                        className={`flex items-start gap-2 rounded-lg border p-2.5 text-sm ${
                          right
                            ? "border-ok bg-ok/10"
                            : chosen
                              ? "border-danger bg-danger/10"
                              : "border-line"
                        }`}
                      >
                        <span className="w-4 shrink-0 font-semibold text-muted">{letter(n)}</span>
                        <span className="flex-1">{o.text}</span>
                        {right && (
                          <Check size={16} className="shrink-0 text-ok" aria-label="Correta" />
                        )}
                        {chosen && !right && (
                          <X size={16} className="shrink-0 text-danger" aria-label="Sua resposta" />
                        )}
                        {chosen && right && <span className="sr-only">Sua resposta</span>}
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <div className="mt-3 grid gap-3 text-sm">
                  <div>
                    <p className="text-xs font-medium text-muted">Sua resposta</p>
                    <p className="whitespace-pre-wrap">{a?.text?.trim() || "(em branco)"}</p>
                  </div>
                  <div className="rounded-lg bg-bg p-3">
                    <p className="text-xs font-medium text-muted">Resposta esperada</p>
                    <p className="whitespace-pre-wrap">{q.expectedAnswer}</p>
                  </div>
                  {a?.text?.trim() && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {GRADES.map((g) => (
                        <Button
                          key={g.label}
                          size="sm"
                          variant={a.fraction === g.fraction ? "primary" : "secondary"}
                          aria-pressed={a.fraction === g.fraction}
                          onClick={() => void grade(q, g.fraction)}
                        >
                          {g.label}
                        </Button>
                      ))}
                      {aiOn && (
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={grading.has(q.id)}
                          onClick={() => void gradeWithAi([q])}
                        >
                          <Sparkles size={16} aria-hidden />
                          {grading.has(q.id) ? "Corrigindo…" : "Corrigir com IA"}
                        </Button>
                      )}
                    </div>
                  )}
                  {a?.gradedBy === "ai" && (
                    <p
                      className="rounded-lg border border-line p-3 text-sm"
                      data-testid="ai-feedback"
                    >
                      <span className="font-medium">
                        IA: {Math.round((a.fraction ?? 0) * 100)}% dos pontos.
                      </span>{" "}
                      <span className="whitespace-pre-wrap">{a.feedback}</span>
                      <span className="mt-1 block text-xs text-muted">
                        Não concorda? Marque Certo, Parcial ou Errado.
                      </span>
                    </p>
                  )}
                  {errors.get(q.id) && <p className="text-danger">{errors.get(q.id)}</p>}
                </div>
              )}

              {q.explanation && (
                <p className="mt-3 border-t border-line pt-3 text-sm text-muted">
                  <span className="font-medium text-fg">Explicação: </span>
                  {q.explanation}
                </p>
              )}
            </li>
          );
        })}
      </ol>

      <ConfirmDialog
        open={removing}
        onClose={() => setRemoving(false)}
        title="Excluir esta tentativa?"
        message="A nota dela deixa de aparecer no histórico da prova."
        confirmLabel="Excluir"
        onConfirm={async () => {
          await deleteAttempt(db, attempt.id);
          navigate(`/provas/${attempt.examId}`);
        }}
      />
    </>
  );
}
