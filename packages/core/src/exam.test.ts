import { describe, expect, it } from "vitest";
import {
  type AnswerLike,
  answerFraction,
  attemptOrder,
  cardQuestion,
  crossedWarning,
  distractorsFor,
  examDeadline,
  formatClock,
  isExpired,
  missedQuestionIds,
  type QuestionLike,
  questionsFromCards,
  remainingMs,
  scoreAttempt,
  seededRandom,
  validateQuestion,
} from "./exam";

const multiple = (id: string, points = 1): QuestionLike => ({
  id,
  type: "multiple",
  prompt: `Questão ${id}`,
  options: [
    { id: "a", text: "Certa" },
    { id: "b", text: "Errada" },
    { id: "c", text: "Outra" },
  ],
  correctOptionId: "a",
  expectedAnswer: null,
  points,
});
const essay = (id: string, points = 1): QuestionLike => ({
  id,
  type: "essay",
  prompt: `Explique ${id}`,
  options: [],
  correctOptionId: null,
  expectedAnswer: "Resposta",
  points,
});
const answer = (questionId: string, a: Partial<AnswerLike>): AnswerLike => ({
  questionId,
  optionId: null,
  text: null,
  fraction: null,
  ...a,
});

describe("nota da prova", () => {
  it("corrige múltipla escolha, conta em branco e pendentes", () => {
    const questions = [multiple("1"), multiple("2"), multiple("3", 2), essay("4"), essay("5")];
    const s = scoreAttempt(questions, [
      answer("1", { optionId: "a" }),
      answer("2", { optionId: "b" }),
      answer("4", { text: "minha resposta" }),
      answer("5", { text: "  " }),
    ]);
    expect(s).toMatchObject({
      score: 1,
      maxScore: 6,
      correct: 1,
      wrong: 1,
      blank: 2,
      pending: 1,
      partial: 0,
    });
    expect(s.grade).toBe(1.7);
    expect(s.byType.multiple).toEqual({ score: 1, maxScore: 4, count: 3 });
    expect(s.byType.essay).toEqual({ score: 0, maxScore: 2, count: 2 });
  });

  it("usa a correção da dissertativa (inclusive parcial) e a fração gravada na entrega", () => {
    const questions = [essay("1", 2), essay("2"), multiple("3")];
    const s = scoreAttempt(questions, [
      answer("1", { text: "x", fraction: 0.5 }),
      answer("2", { text: "y", fraction: 1 }),
      // Gravada como certa na entrega; a prova foi editada depois e a certa mudou.
      answer("3", { optionId: "b", fraction: 1 }),
    ]);
    expect(s).toMatchObject({ score: 3, maxScore: 4, correct: 2, partial: 1, pending: 0 });
    expect(s.grade).toBe(7.5);
  });

  it("prova vazia não divide por zero", () => {
    expect(scoreAttempt([], []).grade).toBe(0);
  });

  it("fração limitada entre 0 e 1", () => {
    expect(answerFraction(essay("1"), answer("1", { text: "x", fraction: 3 }))).toBe(1);
  });

  it("erradas, parciais e em branco entram no refazer; pendentes não", () => {
    const questions = [multiple("1"), multiple("2"), essay("3"), essay("4"), essay("5")];
    const ids = missedQuestionIds(questions, [
      answer("1", { optionId: "a" }),
      answer("2", { optionId: "c" }),
      answer("3", { text: "x", fraction: 0.5 }),
      answer("4", { text: "pendente" }),
    ]);
    expect(ids).toEqual(["2", "3", "5"]);
  });
});

describe("ordem sorteada", () => {
  const questions = Array.from({ length: 8 }, (_, i) => multiple(String(i)));

  it("é a mesma para a mesma semente e respeita as opções", () => {
    const both = { shuffleQuestions: true, shuffleOptions: true };
    const a = attemptOrder(questions, both, "tentativa-1");
    expect(attemptOrder(questions, both, "tentativa-1")).toEqual(a);
    expect([...a.questions].sort()).toEqual(questions.map((q) => q.id).sort());
    expect(attemptOrder(questions, both, "tentativa-2").questions).not.toEqual(a.questions);

    const none = attemptOrder(questions, { shuffleQuestions: false, shuffleOptions: false }, "x");
    expect(none.questions).toEqual(questions.map((q) => q.id));
    expect(none.options["0"]).toEqual(["a", "b", "c"]);
  });

  it("dissertativas não têm ordem de alternativas", () => {
    const order = attemptOrder([essay("e")], { shuffleQuestions: true, shuffleOptions: true }, "s");
    expect(order.options).toEqual({});
  });

  it("gerador com semente fica entre 0 e 1", () => {
    const r = seededRandom("abc");
    for (let i = 0; i < 100; i++) {
      const n = r();
      expect(n).toBeGreaterThanOrEqual(0);
      expect(n).toBeLessThan(1);
    }
  });
});

describe("tempo da prova", () => {
  it("prazo, restante e fim", () => {
    expect(examDeadline(1000, null)).toBeNull();
    expect(examDeadline(1000, 0)).toBeNull();
    const deadline = examDeadline(1000, 30) as number;
    expect(deadline).toBe(1000 + 30 * 60_000);
    expect(remainingMs(deadline, deadline - 5000)).toBe(5000);
    expect(remainingMs(deadline, deadline + 5000)).toBe(0);
    expect(remainingMs(null, 0)).toBeNull();
    expect(isExpired(deadline, deadline)).toBe(true);
    expect(isExpired(null, Number.MAX_SAFE_INTEGER)).toBe(false);
  });

  it("formata o relógio", () => {
    expect(formatClock(9_000)).toBe("0:09");
    expect(formatClock(12 * 60_000 + 7_000)).toBe("12:07");
    expect(formatClock(3_903_000)).toBe("1:05:03");
    expect(formatClock(-1)).toBe("0:00");
  });

  it("avisa ao cruzar 5 min e 1 min, uma vez", () => {
    expect(crossedWarning(301_000, 299_000)).toBe(300_000);
    expect(crossedWarning(299_000, 298_000)).toBeNull();
    expect(crossedWarning(61_000, 59_000)).toBe(60_000);
    expect(crossedWarning(null, 10)).toBeNull();
  });
});

describe("validação de questão", () => {
  const base = {
    prompt: "Qual?",
    points: 1,
    correctOptionId: "a",
    expectedAnswer: null,
  };

  it("múltipla escolha", () => {
    expect(
      validateQuestion({
        ...base,
        type: "multiple",
        options: [
          { id: "a", text: "Sim" },
          { id: "b", text: "Não" },
        ],
      }),
    ).toEqual([]);
    expect(
      validateQuestion({ ...base, type: "multiple", options: [{ id: "a", text: "Só uma" }] }),
    ).toContain("Use de 2 a 6 alternativas.");
    expect(
      validateQuestion({
        ...base,
        type: "multiple",
        options: [
          { id: "a", text: "Ação" },
          { id: "b", text: " acao " },
        ],
      }),
    ).toContain("Há alternativas repetidas.");
    expect(
      validateQuestion({
        ...base,
        type: "multiple",
        correctOptionId: null,
        options: [
          { id: "a", text: "x" },
          { id: "b", text: "" },
        ],
      }),
    ).toEqual(["Preencha todas as alternativas.", "Marque a alternativa correta."]);
  });

  it("dissertativa e campos comuns", () => {
    expect(
      validateQuestion({ ...base, type: "essay", options: [], expectedAnswer: "Porque sim" }),
    ).toEqual([]);
    expect(
      validateQuestion({ ...base, prompt: " ", points: 0, type: "essay", options: [] }),
    ).toEqual([
      "Escreva o enunciado.",
      "O peso precisa ser maior que zero.",
      "Escreva a resposta esperada.",
    ]);
    expect(
      validateQuestion({
        ...base,
        prompt: "",
        imageAssetId: "hash",
        type: "essay",
        options: [],
        expectedAnswer: "x",
      }),
    ).toEqual([]);
  });
});

describe("questões a partir de cards", () => {
  const cards = [
    { cardId: "c1", front: "Capital da França?", back: "Paris" },
    { cardId: "c2", front: "Capital da Itália?", back: "Roma" },
    { cardId: "c3", front: "Capital da Espanha?", back: "Madri" },
    { cardId: "c4", front: "Capital de Portugal?", back: "Lisboa" },
    {
      cardId: "c5",
      noteId: "n1",
      cloze: "A {{c1::mitocôndria::organela}} gera energia.",
      index: 1,
    },
  ];

  it("lacuna vira enunciado com espaço", () => {
    expect(cardQuestion(cards[4] as never)).toEqual({
      prompt: "A _____ (organela) gera energia.",
      answer: "mitocôndria",
      extra: "",
    });
  });

  it("alternativas erradas sem repetir a certa", () => {
    const wrong = distractorsFor("Paris", ["Paris", "paris", "Roma", "Roma", "", "Lisboa"], 3);
    expect(wrong.sort()).toEqual(["Lisboa", "Roma"]);
  });

  it("múltipla escolha com a certa entre as alternativas", () => {
    const qs = questionsFromCards(cards, {
      mode: "multiple",
      optionCount: 4,
      random: seededRandom("x"),
    });
    expect(qs).toHaveLength(5);
    for (const q of qs) {
      expect(q.type).toBe("multiple");
      expect(q.options).toHaveLength(4);
      expect(validateQuestion(q)).toEqual([]);
    }
    const first = qs[0];
    expect(first?.options.find((o) => o.id === first.correctOptionId)?.text).toBe("Paris");
    expect(qs[4]).toMatchObject({ sourceCardId: "c5", sourceNoteId: "n1" });
  });

  it("dissertativa e misto; sem alternativas suficientes vira dissertativa", () => {
    const essays = questionsFromCards(cards, { mode: "essay" });
    expect(essays.every((q) => q.type === "essay")).toBe(true);
    expect(essays[0]?.expectedAnswer).toBe("Paris");

    const mixed = questionsFromCards(cards, { mode: "mixed" });
    expect(mixed.map((q) => q.type)).toEqual([
      "multiple",
      "essay",
      "multiple",
      "essay",
      "multiple",
    ]);

    const alone = questionsFromCards([cards[0] as never], { mode: "multiple" });
    expect(alone[0]?.type).toBe("essay");
  });

  it("descarta cards sem pergunta ou sem resposta", () => {
    expect(
      questionsFromCards([{ cardId: "x", front: "Pergunta", back: " " }], { mode: "essay" }),
    ).toEqual([]);
  });
});
