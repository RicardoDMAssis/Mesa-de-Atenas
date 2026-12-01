import { and, asc, count, desc, eq, inArray, isNull, max, sql } from "drizzle-orm";
import type { Db } from "../client";
import {
  type ExamSettingsColumn,
  examAnswers,
  examAttempts,
  examQuestions,
  exams,
  studySessions,
} from "../schema";
import { active } from "./base";

/*
 * Provas e testes. Este módulo só guarda e lê: nota, ordem sorteada e prazo são regras puras
 * de `packages/core/exam` e quem junta as duas coisas é o app. Nada aqui toca em `cards`.
 */

export type Exam = typeof exams.$inferSelect;
export type ExamQuestion = typeof examQuestions.$inferSelect;
export type ExamAttempt = typeof examAttempts.$inferSelect;
export type ExamAnswer = typeof examAnswers.$inferSelect;
export type ExamSource = Exam["source"];

export interface QuestionInput {
  type: "multiple" | "essay";
  prompt: string;
  imageAssetId?: string | null;
  options?: { id: string; text: string }[];
  correctOptionId?: string | null;
  expectedAnswer?: string | null;
  explanation?: string | null;
  points?: number;
  sourceCardId?: string | null;
  sourceNoteId?: string | null;
}

export interface ExamInput {
  title: string;
  subjectId?: string | null;
  deckId?: string | null;
  timeLimitMin?: number | null;
  settings?: ExamSettingsColumn;
  source?: ExamSource;
}

const questionRow = (examId: string, q: QuestionInput, position: number) => ({
  examId,
  position,
  type: q.type,
  prompt: q.prompt.trim(),
  imageAssetId: q.imageAssetId ?? null,
  options:
    q.type === "multiple" ? (q.options ?? []).map((o) => ({ id: o.id, text: o.text.trim() })) : [],
  correctOptionId: q.type === "multiple" ? (q.correctOptionId ?? null) : null,
  expectedAnswer: q.type === "essay" ? (q.expectedAnswer?.trim() ?? "") : null,
  explanation: q.explanation?.trim() || null,
  points: q.points && q.points > 0 ? q.points : 1,
  sourceCardId: q.sourceCardId ?? null,
  sourceNoteId: q.sourceNoteId ?? null,
});

const cleanLimit = (min: number | null | undefined) =>
  min && min > 0 ? Math.min(Math.round(min), 24 * 60) : null;

// ---------- provas ----------

/** Cria a prova (com as questões, se vierem) e devolve o id. */
export async function createExam(
  db: Db,
  input: ExamInput & { questions?: QuestionInput[] },
): Promise<string> {
  const [row] = await db
    .insert(exams)
    .values({
      title: input.title.trim() || "Prova sem título",
      subjectId: input.subjectId ?? null,
      deckId: input.deckId ?? null,
      timeLimitMin: cleanLimit(input.timeLimitMin),
      settings: input.settings ?? { shuffleQuestions: false, shuffleOptions: false },
      source: input.source ?? "manual",
    })
    .returning({ id: exams.id });
  if (!row) throw new Error("Não foi possível criar a prova.");
  const questions = input.questions ?? [];
  // Lotes pequenos, bem abaixo do limite de parâmetros do SQLite.
  for (let i = 0; i < questions.length; i += 40) {
    await db
      .insert(examQuestions)
      .values(questions.slice(i, i + 40).map((q, n) => questionRow(row.id, q, i + n)));
  }
  return row.id;
}

export async function getExam(db: Db, id: string): Promise<Exam | undefined> {
  const [row] = await db
    .select()
    .from(exams)
    .where(and(eq(exams.id, id), active(exams)));
  return row;
}

export async function updateExam(db: Db, id: string, patch: Partial<ExamInput>): Promise<void> {
  const { timeLimitMin, title, ...rest } = patch;
  await db
    .update(exams)
    .set({
      ...rest,
      ...(title !== undefined ? { title: title.trim() || "Prova sem título" } : {}),
      ...(timeLimitMin !== undefined ? { timeLimitMin: cleanLimit(timeLimitMin) } : {}),
    })
    .where(eq(exams.id, id));
}

/** Exclui a prova (questões e tentativas deixam de aparecer junto). */
export async function deleteExam(db: Db, id: string): Promise<void> {
  const now = Date.now();
  await db.batch([
    db
      .update(examQuestions)
      .set({ deletedAt: now, updatedAt: now })
      .where(and(eq(examQuestions.examId, id), active(examQuestions))),
    db
      .update(examAttempts)
      .set({ deletedAt: now, updatedAt: now })
      .where(and(eq(examAttempts.examId, id), active(examAttempts))),
    db.update(exams).set({ deletedAt: now, updatedAt: now }).where(eq(exams.id, id)),
  ]);
}

/** Cópia da prova com as questões (sem as tentativas). */
export async function duplicateExam(db: Db, id: string): Promise<string> {
  const exam = await getExam(db, id);
  if (!exam) throw new Error("Prova não encontrada.");
  const questions = await listQuestions(db, id);
  return createExam(db, {
    title: `${exam.title} (cópia)`,
    subjectId: exam.subjectId,
    deckId: exam.deckId,
    timeLimitMin: exam.timeLimitMin,
    settings: exam.settings,
    source: exam.source,
    questions: questions.map((q) => ({ ...q })),
  });
}

export interface ExamSummary extends Exam {
  questionCount: number;
  attemptCount: number;
  /** Última tentativa entregue. */
  last: Pick<ExamAttempt, "id" | "score" | "maxScore" | "finishedAt" | "status"> | null;
  /** Tentativa em andamento, se houver. */
  inProgress: Pick<ExamAttempt, "id" | "deadline" | "startedAt"> | null;
}

/** Provas, da mexida mais recentemente para a mais antiga, com números para a lista. */
export async function listExams(db: Db): Promise<ExamSummary[]> {
  const list = await db.select().from(exams).where(active(exams)).orderBy(desc(exams.updatedAt));
  if (list.length === 0) return [];
  const ids = list.map((e) => e.id);
  const [counts, attempts] = await Promise.all([
    db
      .select({ examId: examQuestions.examId, n: count() })
      .from(examQuestions)
      .where(and(inArray(examQuestions.examId, ids), active(examQuestions)))
      .groupBy(examQuestions.examId),
    db
      .select()
      .from(examAttempts)
      .where(and(inArray(examAttempts.examId, ids), active(examAttempts)))
      .orderBy(desc(examAttempts.startedAt)),
  ]);
  const countOf = new Map(counts.map((c) => [c.examId, c.n]));
  return list.map((exam) => {
    const mine = attempts.filter((a) => a.examId === exam.id);
    const last = mine.find((a) => a.status !== "in_progress") ?? null;
    const open = mine.find((a) => a.status === "in_progress") ?? null;
    return {
      ...exam,
      questionCount: countOf.get(exam.id) ?? 0,
      attemptCount: mine.filter((a) => a.status !== "in_progress").length,
      last: last && {
        id: last.id,
        score: last.score,
        maxScore: last.maxScore,
        finishedAt: last.finishedAt,
        status: last.status,
      },
      inProgress: open && { id: open.id, deadline: open.deadline, startedAt: open.startedAt },
    };
  });
}

/** Mexer numa questão conta como mexer na prova (a lista ordena por isso). */
const touch = (db: Db, examId: string) =>
  db.update(exams).set({ updatedAt: Date.now() }).where(eq(exams.id, examId));

// ---------- questões ----------

export function listQuestions(db: Db, examId: string): Promise<ExamQuestion[]> {
  return db
    .select()
    .from(examQuestions)
    .where(and(eq(examQuestions.examId, examId), active(examQuestions)))
    .orderBy(asc(examQuestions.position), asc(examQuestions.createdAt));
}

/** Questões pelos ids, inclusive excluídas (uma tentativa antiga continua mostrando todas). */
export async function questionsByIds(db: Db, ids: string[]): Promise<ExamQuestion[]> {
  if (ids.length === 0) return [];
  const rows = await db.select().from(examQuestions).where(inArray(examQuestions.id, ids));
  const byId = new Map(rows.map((r) => [r.id, r]));
  return ids.map((id) => byId.get(id)).filter((q): q is ExamQuestion => q !== undefined);
}

export async function addQuestion(db: Db, examId: string, input: QuestionInput): Promise<string> {
  const [last] = await db
    .select({ p: max(examQuestions.position) })
    .from(examQuestions)
    .where(and(eq(examQuestions.examId, examId), active(examQuestions)));
  const [row] = await db
    .insert(examQuestions)
    .values(questionRow(examId, input, (last?.p ?? -1) + 1))
    .returning({ id: examQuestions.id });
  if (!row) throw new Error("Não foi possível criar a questão.");
  await touch(db, examId);
  return row.id;
}

/** Acrescenta várias questões no fim da prova (ex.: geradas com IA ou de um baralho). */
export async function addQuestions(db: Db, examId: string, inputs: QuestionInput[]): Promise<void> {
  if (inputs.length === 0) return;
  const [last] = await db
    .select({ p: max(examQuestions.position) })
    .from(examQuestions)
    .where(and(eq(examQuestions.examId, examId), active(examQuestions)));
  const start = (last?.p ?? -1) + 1;
  // Lotes pequenos, bem abaixo do limite de parâmetros do SQLite.
  for (let i = 0; i < inputs.length; i += 40) {
    await db
      .insert(examQuestions)
      .values(inputs.slice(i, i + 40).map((q, n) => questionRow(examId, q, start + i + n)));
  }
  await touch(db, examId);
}

export async function updateQuestion(db: Db, id: string, input: QuestionInput): Promise<void> {
  const [current] = await db.select().from(examQuestions).where(eq(examQuestions.id, id));
  if (!current) return;
  const { examId, position, ...values } = questionRow(current.examId, input, current.position);
  await db.update(examQuestions).set(values).where(eq(examQuestions.id, id));
  await touch(db, examId);
}

export async function deleteQuestion(db: Db, id: string): Promise<void> {
  const [current] = await db.select().from(examQuestions).where(eq(examQuestions.id, id));
  if (!current) return;
  const now = Date.now();
  await db
    .update(examQuestions)
    .set({ deletedAt: now, updatedAt: now })
    .where(eq(examQuestions.id, id));
  await touch(db, current.examId);
}

/** Sobe (-1) ou desce (+1) uma questão; renumera a prova inteira. */
export async function moveQuestion(db: Db, id: string, direction: -1 | 1): Promise<void> {
  const [current] = await db.select().from(examQuestions).where(eq(examQuestions.id, id));
  if (!current) return;
  const list = await listQuestions(db, current.examId);
  const i = list.findIndex((q) => q.id === id);
  const j = i + direction;
  if (i < 0 || j < 0 || j >= list.length) return;
  const order = [...list];
  [order[i], order[j]] = [order[j] as ExamQuestion, order[i] as ExamQuestion];
  const [first, ...rest] = order.map((q, position) =>
    db.update(examQuestions).set({ position }).where(eq(examQuestions.id, q.id)),
  );
  if (first) await db.batch([first, ...rest, touch(db, current.examId)]);
}

// ---------- tentativas ----------

/** Abre uma tentativa (e a sessão de estudo dela) e devolve o id. */
export async function createAttempt(
  db: Db,
  input: {
    examId: string;
    startedAt: number;
    deadline: number | null;
    order: { questions: string[]; options: Record<string, string[]> };
    maxScore: number;
  },
): Promise<string> {
  const exam = await getExam(db, input.examId);
  const [session] = await db
    .insert(studySessions)
    .values({
      kind: "exam",
      startedAt: input.startedAt,
      subjectId: exam?.subjectId ?? null,
      deckId: exam?.deckId ?? null,
    })
    .returning({ id: studySessions.id });
  const [row] = await db
    .insert(examAttempts)
    .values({
      examId: input.examId,
      startedAt: input.startedAt,
      deadline: input.deadline,
      order: input.order,
      maxScore: input.maxScore,
      sessionId: session?.id ?? null,
    })
    .returning({ id: examAttempts.id });
  if (!row) throw new Error("Não foi possível começar a prova.");
  await touch(db, input.examId);
  return row.id;
}

export async function getAttempt(db: Db, id: string): Promise<ExamAttempt | undefined> {
  const [row] = await db
    .select()
    .from(examAttempts)
    .where(and(eq(examAttempts.id, id), active(examAttempts)));
  return row;
}

/** Tentativas de uma prova, da mais recente para a mais antiga. */
export function listAttempts(db: Db, examId: string): Promise<ExamAttempt[]> {
  return db
    .select()
    .from(examAttempts)
    .where(and(eq(examAttempts.examId, examId), active(examAttempts)))
    .orderBy(desc(examAttempts.startedAt));
}

/** Tentativas em andamento de todas as provas (para entregar as que passaram do prazo). */
export function listOpenAttempts(db: Db): Promise<ExamAttempt[]> {
  return db
    .select()
    .from(examAttempts)
    .where(and(eq(examAttempts.status, "in_progress"), active(examAttempts)))
    .orderBy(desc(examAttempts.startedAt));
}

export async function setAttemptProgress(
  db: Db,
  id: string,
  patch: { currentIndex?: number; flagged?: string[] },
): Promise<void> {
  await db.update(examAttempts).set(patch).where(eq(examAttempts.id, id));
}

export async function deleteAttempt(db: Db, id: string): Promise<void> {
  const now = Date.now();
  await db
    .update(examAttempts)
    .set({ deletedAt: now, updatedAt: now })
    .where(eq(examAttempts.id, id));
}

// ---------- respostas ----------

export function listAnswers(db: Db, attemptId: string): Promise<ExamAnswer[]> {
  return db
    .select()
    .from(examAnswers)
    .where(and(eq(examAnswers.attemptId, attemptId), active(examAnswers)));
}

/** Grava a resposta de uma questão (uma linha por questão; responder de novo substitui). */
export async function saveAnswer(
  db: Db,
  attemptId: string,
  questionId: string,
  answer: { optionId?: string | null; text?: string | null },
): Promise<void> {
  const now = Date.now();
  const values = {
    optionId: answer.optionId ?? null,
    text: answer.text ?? null,
    fraction: null,
    feedback: null,
    gradedBy: null,
    answeredAt: now,
  };
  await db
    .insert(examAnswers)
    .values({ attemptId, questionId, ...values })
    .onConflictDoUpdate({
      target: [examAnswers.attemptId, examAnswers.questionId],
      set: { ...values, updatedAt: now, deletedAt: null },
    });
}

/** Correção de uma questão (fração dos pontos de 0 a 1). Cria a linha se não houver resposta. */
export async function gradeAnswer(
  db: Db,
  attemptId: string,
  questionId: string,
  grade: { fraction: number; gradedBy: "auto" | "self" | "ai"; feedback?: string | null },
): Promise<void> {
  const now = Date.now();
  const values = {
    fraction: Math.min(1, Math.max(0, grade.fraction)),
    gradedBy: grade.gradedBy,
    feedback: grade.feedback ?? null,
  };
  await db
    .insert(examAnswers)
    .values({ attemptId, questionId, answeredAt: now, ...values })
    .onConflictDoUpdate({
      target: [examAnswers.attemptId, examAnswers.questionId],
      set: { ...values, updatedAt: now },
    });
}

/**
 * Entrega a tentativa: grava as correções automáticas, a nota e o estado, e fecha a sessão de
 * estudo (no prazo, se ele já tinha passado).
 */
export async function finishAttempt(
  db: Db,
  id: string,
  input: {
    finishedAt: number;
    score: number;
    status: "grading" | "done";
    grades: { questionId: string; fraction: number }[];
  },
): Promise<void> {
  const attempt = await getAttempt(db, id);
  if (attempt?.status !== "in_progress") return;
  for (const g of input.grades) {
    await gradeAnswer(db, id, g.questionId, { fraction: g.fraction, gradedBy: "auto" });
  }
  const ended =
    attempt.deadline !== null ? Math.min(input.finishedAt, attempt.deadline) : input.finishedAt;
  await db
    .update(examAttempts)
    .set({ finishedAt: ended, score: input.score, status: input.status })
    .where(eq(examAttempts.id, id));
  if (attempt.sessionId) {
    await db
      .update(studySessions)
      .set({ endedAt: ended })
      .where(and(eq(studySessions.id, attempt.sessionId), isNull(studySessions.endedAt)));
  }
}

/** Atualiza a nota depois de uma correção (e o estado, quando não falta mais nada). */
export async function setAttemptScore(
  db: Db,
  id: string,
  input: { score: number; status: "grading" | "done" },
): Promise<void> {
  await db
    .update(examAttempts)
    .set(input)
    .where(and(eq(examAttempts.id, id), sql`${examAttempts.status} <> 'in_progress'`));
}
