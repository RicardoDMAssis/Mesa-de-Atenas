import { describe, expect, it } from "vitest";
import { openDb } from "../client";
import { nodeDriver } from "../testing";
import { exportData, importData } from "./backup";
import {
  addQuestion,
  addQuestions,
  createAttempt,
  createExam,
  deleteExam,
  deleteQuestion,
  duplicateExam,
  finishAttempt,
  getAttempt,
  getExam,
  gradeAnswer,
  listAnswers,
  listAttempts,
  listExams,
  listOpenAttempts,
  listQuestions,
  moveQuestion,
  type QuestionInput,
  questionsByIds,
  saveAnswer,
  setAttemptProgress,
  setAttemptScore,
  updateExam,
  updateQuestion,
} from "./exams";
import { activitySince } from "./sessions";

const open = async () => (await openDb(nodeDriver())).db;

const multiple: QuestionInput = {
  type: "multiple",
  prompt: " Capital da França? ",
  options: [
    { id: "a", text: "Paris" },
    { id: "b", text: " Roma " },
  ],
  correctOptionId: "a",
  explanation: "",
};
const essay: QuestionInput = {
  type: "essay",
  prompt: "Explique a fotossíntese.",
  expectedAnswer: "Luz + CO2 + água → glicose + O2",
  points: 2,
  // Campos de múltipla escolha são ignorados numa dissertativa.
  options: [{ id: "x", text: "x" }],
  correctOptionId: "x",
};

const order = (ids: string[]) => ({ questions: ids, options: {} });

describe("provas", () => {
  it("cria com questões, limpa os campos e lista com números", async () => {
    const db = await open();
    const id = await createExam(db, {
      title: "  Geografia ",
      timeLimitMin: 30.4,
      source: "ai",
      questions: [multiple, essay],
    });
    const exam = await getExam(db, id);
    expect(exam).toMatchObject({ title: "Geografia", timeLimitMin: 30, source: "ai" });
    expect(exam?.settings).toEqual({ shuffleQuestions: false, shuffleOptions: false });

    const questions = await listQuestions(db, id);
    expect(questions.map((q) => [q.position, q.type, q.prompt])).toEqual([
      [0, "multiple", "Capital da França?"],
      [1, "essay", "Explique a fotossíntese."],
    ]);
    expect(questions[0]?.options).toEqual([
      { id: "a", text: "Paris" },
      { id: "b", text: "Roma" },
    ]);
    expect(questions[0]?.explanation).toBeNull();
    expect(questions[1]).toMatchObject({ options: [], correctOptionId: null, points: 2 });

    const [summary] = await listExams(db);
    expect(summary).toMatchObject({ id, questionCount: 2, attemptCount: 0, last: null });

    await updateExam(db, id, { title: "", timeLimitMin: 0 });
    expect(await getExam(db, id)).toMatchObject({ title: "Prova sem título", timeLimitMin: null });
  });

  it("edita, exclui, reordena e duplica questões", async () => {
    const db = await open();
    const id = await createExam(db, { title: "P", questions: [multiple] });
    const second = await addQuestion(db, id, essay);
    const third = await addQuestion(db, id, { ...essay, prompt: "Terceira" });
    await moveQuestion(db, third, -1);
    expect((await listQuestions(db, id)).map((q) => q.id).slice(1)).toEqual([third, second]);
    await moveQuestion(db, third, -1);
    await moveQuestion(db, third, -1); // já é a primeira: nada muda
    expect((await listQuestions(db, id))[0]?.id).toBe(third);

    await updateQuestion(db, second, { ...essay, prompt: "Nova", points: 0 });
    expect((await listQuestions(db, id)).find((q) => q.id === second)).toMatchObject({
      prompt: "Nova",
      points: 1,
    });

    await deleteQuestion(db, third);
    expect(await listQuestions(db, id)).toHaveLength(2);
    // Excluída continua acessível pelo id (tentativas antigas).
    expect((await questionsByIds(db, [third, second])).map((q) => q.id)).toEqual([third, second]);

    const copy = await duplicateExam(db, id);
    expect((await getExam(db, copy))?.title).toBe("P (cópia)");
    expect((await listQuestions(db, copy)).map((q) => q.prompt)).toEqual(
      (await listQuestions(db, id)).map((q) => q.prompt),
    );
  });

  it("acrescenta várias questões no fim, depois das que já existem", async () => {
    const db = await open();
    const id = await createExam(db, { title: "P", questions: [multiple, essay] });
    await deleteQuestion(db, (await listQuestions(db, id))[1]?.id ?? "");
    await addQuestions(db, id, [
      { ...essay, prompt: "Nova 1" },
      { ...essay, prompt: "Nova 2" },
    ]);
    await addQuestions(db, id, []);
    const list = await listQuestions(db, id);
    expect(list.map((q) => q.prompt)).toEqual(["Capital da França?", "Nova 1", "Nova 2"]);
    expect(list.map((q) => q.position)).toEqual([0, 1, 2]);
  });

  it("tentativa: responder, entregar, corrigir e contar no progresso", async () => {
    const db = await open();
    const id = await createExam(db, { title: "P", questions: [multiple, essay] });
    const [q1, q2] = (await listQuestions(db, id)).map((q) => q.id) as [string, string];
    const attemptId = await createAttempt(db, {
      examId: id,
      startedAt: 1_000,
      deadline: 1_000 + 600_000,
      order: order([q2, q1]),
      maxScore: 3,
    });
    expect((await listOpenAttempts(db)).map((a) => a.id)).toEqual([attemptId]);
    expect((await listExams(db))[0]?.inProgress).toMatchObject({ id: attemptId, startedAt: 1_000 });

    await saveAnswer(db, attemptId, q1, { optionId: "b" });
    await saveAnswer(db, attemptId, q1, { optionId: "a" }); // trocou de ideia
    await saveAnswer(db, attemptId, q2, { text: "Com luz" });
    await setAttemptProgress(db, attemptId, { currentIndex: 1, flagged: [q2] });
    const answers = await listAnswers(db, attemptId);
    expect(answers).toHaveLength(2);
    expect(answers.find((a) => a.questionId === q1)?.optionId).toBe("a");
    expect(await getAttempt(db, attemptId)).toMatchObject({ currentIndex: 1, flagged: [q2] });

    // Entregue depois do prazo: termina no prazo.
    await finishAttempt(db, attemptId, {
      finishedAt: 1_000 + 900_000,
      score: 1,
      status: "grading",
      grades: [{ questionId: q1, fraction: 1 }],
    });
    const done = await getAttempt(db, attemptId);
    expect(done).toMatchObject({ status: "grading", score: 1, finishedAt: 601_000 });
    expect((await listAnswers(db, attemptId)).find((a) => a.questionId === q1)).toMatchObject({
      fraction: 1,
      gradedBy: "auto",
    });
    expect(await listOpenAttempts(db)).toEqual([]);

    // Entregar de novo não muda nada.
    await finishAttempt(db, attemptId, { finishedAt: 0, score: 0, status: "done", grades: [] });
    expect((await getAttempt(db, attemptId))?.score).toBe(1);

    await gradeAnswer(db, attemptId, q2, { fraction: 0.5, gradedBy: "ai", feedback: "Faltou CO2" });
    await setAttemptScore(db, attemptId, { score: 2, status: "done" });
    expect(await getAttempt(db, attemptId)).toMatchObject({ status: "done", score: 2 });
    expect((await listAnswers(db, attemptId)).find((a) => a.questionId === q2)).toMatchObject({
      text: "Com luz",
      fraction: 0.5,
      feedback: "Faltou CO2",
    });

    const [summary] = await listExams(db);
    expect(summary).toMatchObject({ attemptCount: 1, inProgress: null });
    expect(summary?.last).toMatchObject({ id: attemptId, score: 2, maxScore: 3 });

    const activity = await activitySince(db, 0);
    expect(activity.exams).toEqual([{ at: 601_000, minutes: 10 }]);
    expect(activity.focus).toEqual([]);

    expect(await listAttempts(db, id)).toHaveLength(1);
  });

  it("excluir a prova esconde questões e tentativas", async () => {
    const db = await open();
    const id = await createExam(db, { title: "P", questions: [multiple] });
    await createAttempt(db, {
      examId: id,
      startedAt: 1,
      deadline: null,
      order: order([]),
      maxScore: 1,
    });
    await deleteExam(db, id);
    expect(await listExams(db)).toEqual([]);
    expect(await listQuestions(db, id)).toEqual([]);
    expect(await listAttempts(db, id)).toEqual([]);
    expect(await getExam(db, id)).toBeUndefined();
  });

  it("entra no backup e volta ao restaurar", async () => {
    const db = await open();
    const id = await createExam(db, { title: "Backup", questions: [multiple, essay] });
    const [q1] = (await listQuestions(db, id)).map((q) => q.id) as [string];
    const attemptId = await createAttempt(db, {
      examId: id,
      startedAt: 5,
      deadline: null,
      order: order([q1]),
      maxScore: 3,
    });
    await saveAnswer(db, attemptId, q1, { optionId: "a" });
    const data = await exportData(db);

    const other = await open();
    await importData(other, data);
    expect((await listExams(other)).map((e) => e.title)).toEqual(["Backup"]);
    expect(await listQuestions(other, id)).toHaveLength(2);
    expect((await listAnswers(other, attemptId))[0]?.optionId).toBe("a");

    // Backup antigo (sem as tabelas de prova) continua abrindo.
    const {
      exams: _e,
      exam_questions: _q,
      exam_attempts: _a,
      exam_answers: _r,
      ...old
    } = data.tables;
    await importData(other, { ...data, tables: old });
    expect(await listExams(other)).toEqual([]);
  });
});
