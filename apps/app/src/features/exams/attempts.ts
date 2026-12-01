import {
  type AnswerLike,
  answerFraction,
  attemptOrder,
  examDeadline,
  isExpired,
  type QuestionLike,
  scoreAttempt,
} from "@estudarella/core";
import {
  createAttempt,
  type Db,
  type Exam,
  type ExamAnswer,
  type ExamAttempt,
  type ExamQuestion,
  finishAttempt,
  getAttempt,
  getExam,
  listAnswers,
  listOpenAttempts,
  listQuestions,
  newId,
  questionsByIds,
  setAttemptScore,
} from "@estudarella/db";
import type { BatchCardItem } from "@estudarella/plugin-api";

/*
 * Junta as regras puras da prova (`@estudarella/core`) com o banco: começar, entregar, corrigir
 * e entregar sozinha a tentativa cujo prazo passou (inclusive com o app fechado).
 */

export const toQuestionLike = (q: ExamQuestion): QuestionLike => ({
  id: q.id,
  type: q.type,
  prompt: q.prompt,
  options: q.options,
  correctOptionId: q.correctOptionId,
  expectedAnswer: q.expectedAnswer,
  points: q.points,
  imageAssetId: q.imageAssetId,
});

export const toAnswerLike = (a: ExamAnswer): AnswerLike => ({
  questionId: a.questionId,
  optionId: a.optionId,
  text: a.text,
  fraction: a.fraction,
});

/** Começa uma tentativa (só com `onlyQuestionIds`, se vier: "refazer só as que errei"). */
export async function startAttempt(
  db: Db,
  examId: string,
  options: { onlyQuestionIds?: string[]; now?: number } = {},
): Promise<string> {
  const exam = await getExam(db, examId);
  if (!exam) throw new Error("Prova não encontrada.");
  let questions = await listQuestions(db, examId);
  if (options.onlyQuestionIds) {
    const only = new Set(options.onlyQuestionIds);
    questions = questions.filter((q) => only.has(q.id));
  }
  if (questions.length === 0) throw new Error("A prova não tem questões.");
  const now = options.now ?? Date.now();
  return createAttempt(db, {
    examId,
    startedAt: now,
    deadline: examDeadline(now, exam.timeLimitMin),
    order: attemptOrder(questions, exam.settings, newId()),
    maxScore: questions.reduce((n, q) => n + q.points, 0),
  });
}

export interface LoadedAttempt {
  attempt: ExamAttempt;
  exam: Exam | undefined;
  /** Na ordem desta tentativa (inclui questões excluídas depois). */
  questions: ExamQuestion[];
  answers: Map<string, ExamAnswer>;
}

export async function loadAttempt(db: Db, attemptId: string): Promise<LoadedAttempt | null> {
  const attempt = await getAttempt(db, attemptId);
  if (!attempt) return null;
  const [exam, questions, answers] = await Promise.all([
    getExam(db, attempt.examId),
    questionsByIds(db, attempt.order.questions),
    listAnswers(db, attemptId),
  ]);
  return { attempt, exam, questions, answers: new Map(answers.map((a) => [a.questionId, a])) };
}

/** Ordem das alternativas de uma questão nesta tentativa. */
export function orderedOptions(attempt: ExamAttempt, q: ExamQuestion): ExamQuestion["options"] {
  const ids = attempt.order.options[q.id];
  if (!ids) return q.options;
  const byId = new Map(q.options.map((o) => [o.id, o]));
  const ordered = ids.map((id) => byId.get(id)).filter((o) => o !== undefined);
  // Alternativa criada depois de começar a tentativa: vai para o fim.
  return [...ordered, ...q.options.filter((o) => !ids.includes(o.id))];
}

export function scoreOf(loaded: Pick<LoadedAttempt, "questions" | "answers">) {
  return scoreAttempt(
    loaded.questions.map(toQuestionLike),
    [...loaded.answers.values()].map(toAnswerLike),
  );
}

/**
 * Entrega: corrige a múltipla escolha e as dissertativas em branco, grava a nota e fecha a sessão.
 * Fica "aguardando correção" se houver dissertativa respondida.
 */
export async function submitAttempt(db: Db, attemptId: string, now = Date.now()): Promise<void> {
  const loaded = await loadAttempt(db, attemptId);
  if (loaded?.attempt.status !== "in_progress") return;
  const grades: { questionId: string; fraction: number }[] = [];
  for (const q of loaded.questions) {
    const answer = loaded.answers.get(q.id);
    const fraction = answerFraction(toQuestionLike(q), answer && toAnswerLike(answer));
    if (fraction !== null && answer?.fraction == null) grades.push({ questionId: q.id, fraction });
  }
  const score = scoreOf(loaded);
  await finishAttempt(db, attemptId, {
    finishedAt: now,
    score: score.score,
    status: score.pending > 0 ? "grading" : "done",
    grades,
  });
}

/** Recalcula a nota depois de corrigir uma dissertativa. */
export async function refreshScore(db: Db, attemptId: string): Promise<void> {
  const loaded = await loadAttempt(db, attemptId);
  if (!loaded || loaded.attempt.status === "in_progress") return;
  const score = scoreOf(loaded);
  await setAttemptScore(db, attemptId, {
    score: score.score,
    status: score.pending > 0 ? "grading" : "done",
  });
}

/** Entrega as tentativas cujo prazo já passou (ex.: o app ficou fechado). Devolve quantas. */
export async function submitExpired(db: Db, now = Date.now()): Promise<number> {
  const open = await listOpenAttempts(db);
  const expired = open.filter((a) => isExpired(a.deadline, now));
  for (const a of expired) await submitAttempt(db, a.id, now);
  return expired.length;
}

/** Cards para as questões erradas/parciais/em branco (enunciado → resposta certa + explicação). */
export function cardsFromMissed(
  loaded: Pick<LoadedAttempt, "questions" | "answers">,
): BatchCardItem[] {
  const out: BatchCardItem[] = [];
  for (const q of loaded.questions) {
    const answer = loaded.answers.get(q.id);
    const fraction = answerFraction(toQuestionLike(q), answer && toAnswerLike(answer));
    if (fraction === null || fraction >= 1) continue;
    const right =
      q.type === "multiple"
        ? (q.options.find((o) => o.id === q.correctOptionId)?.text ?? "")
        : (q.expectedAnswer ?? "");
    const back = [right, q.explanation].filter(Boolean).join("\n\n");
    const front = q.prompt.trim();
    if (front && back) out.push({ front: front.slice(0, 2000), back: back.slice(0, 5000) });
  }
  return out;
}

/** "8,5" */
export const formatGrade = (grade: number) =>
  grade.toLocaleString("pt-BR", { maximumFractionDigits: 1 });

/** Nota 0–10 a partir de pontos. */
export const gradeOf = (score: number | null, maxScore: number) =>
  score === null || maxScore <= 0 ? null : Math.round((score / maxScore) * 100) / 10;
