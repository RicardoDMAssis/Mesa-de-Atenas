import { renderCloze } from "./cloze";

/*
 * Provas e testes: regras puras (nota, ordem sorteada, prazo, validação e conversão de cards em
 * questões). Nada aqui conhece o banco nem a tela.
 */

export type QuestionType = "multiple" | "essay";

export interface ExamOption {
  id: string;
  text: string;
}

/** O que as regras precisam de uma questão. */
export interface QuestionLike {
  id: string;
  type: QuestionType;
  prompt: string;
  options: ExamOption[];
  correctOptionId: string | null;
  expectedAnswer: string | null;
  points: number;
  imageAssetId?: string | null;
}

/** O que as regras precisam de uma resposta. */
export interface AnswerLike {
  questionId: string;
  optionId: string | null;
  text: string | null;
  /** Fração dos pontos (0 a 1). Na dissertativa, `null` = ainda sem correção. */
  fraction: number | null;
}

export const MIN_OPTIONS = 2;
export const MAX_OPTIONS = 6;

/** Respondida? (alternativa marcada ou texto não vazio). */
export function isAnswered(answer: AnswerLike | undefined): boolean {
  return Boolean(answer?.optionId || answer?.text?.trim());
}

/**
 * Fração dos pontos que a resposta vale: múltipla escolha é corrigida na hora; dissertativa em
 * branco vale 0; dissertativa respondida vale o que a correção disser (`null` = pendente).
 * Uma fração já gravada (na entrega) prevalece, para que editar a prova não mude notas antigas.
 */
export function answerFraction(
  question: QuestionLike,
  answer: AnswerLike | undefined,
): number | null {
  if (answer && answer.fraction !== null && answer.fraction !== undefined)
    return clamp01(answer.fraction);
  if (question.type === "multiple") {
    return answer?.optionId && answer.optionId === question.correctOptionId ? 1 : 0;
  }
  return isAnswered(answer) ? null : 0;
}

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));

export interface ExamScore {
  score: number;
  maxScore: number;
  /** 0 a 1 (sobre as questões já corrigidas e as pendentes contando 0). */
  percent: number;
  /** Nota de 0 a 10, com uma casa. */
  grade: number;
  correct: number;
  partial: number;
  wrong: number;
  blank: number;
  /** Dissertativas respondidas ainda sem correção. */
  pending: number;
  byType: Record<QuestionType, { score: number; maxScore: number; count: number }>;
}

export function scoreAttempt(questions: QuestionLike[], answers: AnswerLike[]): ExamScore {
  const byQuestion = new Map(answers.map((a) => [a.questionId, a]));
  const result: ExamScore = {
    score: 0,
    maxScore: 0,
    percent: 0,
    grade: 0,
    correct: 0,
    partial: 0,
    wrong: 0,
    blank: 0,
    pending: 0,
    byType: {
      multiple: { score: 0, maxScore: 0, count: 0 },
      essay: { score: 0, maxScore: 0, count: 0 },
    },
  };
  for (const q of questions) {
    const points = Math.max(0, q.points);
    const answer = byQuestion.get(q.id);
    const fraction = answerFraction(q, answer);
    const type = result.byType[q.type];
    result.maxScore += points;
    type.maxScore += points;
    type.count++;
    if (!isAnswered(answer)) result.blank++;
    else if (fraction === null) result.pending++;
    else if (fraction >= 1) result.correct++;
    else if (fraction > 0) result.partial++;
    else result.wrong++;
    const gained = (fraction ?? 0) * points;
    result.score += gained;
    type.score += gained;
  }
  result.score = round2(result.score);
  result.percent = result.maxScore ? result.score / result.maxScore : 0;
  result.grade = Math.round(result.percent * 100) / 10;
  return result;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Questões que valem refazer: erradas, parciais e em branco (não as pendentes de correção). */
export function missedQuestionIds(questions: QuestionLike[], answers: AnswerLike[]): string[] {
  const byQuestion = new Map(answers.map((a) => [a.questionId, a]));
  return questions
    .filter((q) => {
      const fraction = answerFraction(q, byQuestion.get(q.id));
      return fraction !== null && fraction < 1;
    })
    .map((q) => q.id);
}

// ---------- ordem sorteada ----------

/** Gerador de números pseudoaleatórios a partir de uma semente (mulberry32). */
export function seededRandom(seed: string): () => number {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) {
    h = Math.imul(h ^ seed.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle<T>(items: readonly T[], random: () => number = Math.random): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return out;
}

export interface ExamSettings {
  shuffleQuestions: boolean;
  shuffleOptions: boolean;
}

export const DEFAULT_EXAM_SETTINGS: ExamSettings = {
  shuffleQuestions: false,
  shuffleOptions: false,
};

/** Ordem das questões e das alternativas de uma tentativa (guardada para retomar igual). */
export interface AttemptOrder {
  questions: string[];
  options: Record<string, string[]>;
}

export function attemptOrder(
  questions: Pick<QuestionLike, "id" | "options">[],
  settings: ExamSettings,
  seed: string,
): AttemptOrder {
  const random = seededRandom(seed);
  const ids = questions.map((q) => q.id);
  const options: Record<string, string[]> = {};
  for (const q of questions) {
    if (q.options.length === 0) continue;
    const ids = q.options.map((o) => o.id);
    options[q.id] = settings.shuffleOptions ? shuffle(ids, random) : ids;
  }
  return { questions: settings.shuffleQuestions ? shuffle(ids, random) : ids, options };
}

// ---------- tempo ----------

const MINUTE = 60_000;

/** Prazo (ms) de uma tentativa com tempo; `null` sem tempo. */
export function examDeadline(
  startedAt: number,
  timeLimitMin: number | null | undefined,
): number | null {
  return timeLimitMin && timeLimitMin > 0 ? startedAt + timeLimitMin * MINUTE : null;
}

export function remainingMs(deadline: number | null, now: number): number | null {
  return deadline === null ? null : Math.max(0, deadline - now);
}

export function isExpired(deadline: number | null, now: number): boolean {
  return deadline !== null && now >= deadline;
}

/** "1:05:03", "12:07", "0:09". */
export function formatClock(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const ss = String(s).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

/** Avisos de tempo (ms restantes) mostrados uma vez cada. */
export const TIME_WARNINGS = [5 * MINUTE, MINUTE] as const;

/** Aviso que acabou de ser cruzado entre duas leituras do relógio, se algum. */
export function crossedWarning(before: number | null, after: number | null): number | null {
  if (before === null || after === null) return null;
  return TIME_WARNINGS.find((w) => before > w && after <= w) ?? null;
}

// ---------- validação ----------

export interface QuestionDraft {
  type: QuestionType;
  prompt: string;
  options: ExamOption[];
  correctOptionId: string | null;
  expectedAnswer: string | null;
  points: number;
  imageAssetId?: string | null;
}

const norm = (s: string) =>
  s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();

/** Problemas da questão, em linguagem de usuário (lista vazia = válida). */
export function validateQuestion(q: QuestionDraft): string[] {
  const problems: string[] = [];
  if (!q.prompt.trim() && !q.imageAssetId) problems.push("Escreva o enunciado.");
  if (!(q.points > 0)) problems.push("O peso precisa ser maior que zero.");
  if (q.type === "multiple") {
    const texts = q.options.map((o) => norm(o.text));
    if (q.options.length < MIN_OPTIONS || q.options.length > MAX_OPTIONS) {
      problems.push(`Use de ${MIN_OPTIONS} a ${MAX_OPTIONS} alternativas.`);
    }
    if (texts.some((t) => !t)) problems.push("Preencha todas as alternativas.");
    else if (new Set(texts).size !== texts.length) problems.push("Há alternativas repetidas.");
    if (!q.options.some((o) => o.id === q.correctOptionId)) {
      problems.push("Marque a alternativa correta.");
    }
  } else if (!q.expectedAnswer?.trim()) {
    problems.push("Escreva a resposta esperada.");
  }
  return problems;
}

// ---------- questões a partir de cards (sem IA) ----------

/** Um card como fonte de questão: frente e verso, ou texto de lacuna com o número a perguntar. */
export type CardSource =
  | { cardId: string; noteId?: string | null; front: string; back: string; image?: string }
  | { cardId: string; noteId?: string | null; cloze: string; index: number; extra?: string };

export type QuestionMode = "multiple" | "essay" | "mixed";

export interface GeneratedQuestion extends QuestionDraft {
  explanation: string | null;
  sourceCardId: string | null;
  sourceNoteId: string | null;
}

/** Pergunta e resposta de um card (a lacuna perguntada vira "_____"). */
export function cardQuestion(card: CardSource): { prompt: string; answer: string; extra: string } {
  if ("cloze" in card) {
    let answer = "";
    const prompt = renderCloze(card.cloze, card.index, false)
      .map((s) => {
        if (s.kind !== "hidden") return s.text;
        answer = s.text;
        return s.hint ? `_____ (${s.hint})` : "_____";
      })
      .join("");
    return { prompt: prompt.trim(), answer: answer.trim(), extra: card.extra?.trim() ?? "" };
  }
  return { prompt: card.front.trim(), answer: card.back.trim(), extra: "" };
}

/**
 * Alternativas erradas para `answer`, tiradas de `pool` (respostas de outros cards): sem repetir
 * a certa nem entre si, preferindo tamanhos parecidos com o da certa.
 */
export function distractorsFor(
  answer: string,
  pool: string[],
  count: number,
  random: () => number = Math.random,
): string[] {
  const seen = new Set([norm(answer)]);
  const candidates: string[] = [];
  for (const raw of shuffle(pool, random)) {
    const text = raw.trim();
    const key = norm(text);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    candidates.push(text);
  }
  const target = answer.trim().length;
  candidates.sort((a, b) => Math.abs(a.length - target) - Math.abs(b.length - target));
  // Sorteia entre as mais parecidas, para a prova não sair sempre igual.
  return shuffle(candidates.slice(0, Math.max(count * 2, count)), random).slice(0, count);
}

/**
 * Converte cards em questões. Múltipla escolha usa respostas de outros cards como alternativas
 * erradas; se não houver alternativas suficientes, a questão vira dissertativa. No modo "misto",
 * metade (aproximadamente) vira dissertativa.
 */
export function questionsFromCards(
  cards: CardSource[],
  options: { mode: QuestionMode; optionCount?: number; random?: () => number },
): GeneratedQuestion[] {
  const random = options.random ?? Math.random;
  const optionCount = Math.min(MAX_OPTIONS, Math.max(MIN_OPTIONS, options.optionCount ?? 4));
  const parsed = cards
    .map((card) => ({ card, ...cardQuestion(card) }))
    .filter((c) => (c.prompt || ("image" in c.card && c.card.image)) && c.answer);
  const pool = parsed.map((c) => c.answer);
  return parsed.map((c, i) => {
    const image = "image" in c.card ? (c.card.image ?? null) : null;
    const base = {
      prompt: c.prompt,
      points: 1,
      imageAssetId: image,
      explanation: c.extra || null,
      sourceCardId: c.card.cardId,
      sourceNoteId: c.card.noteId ?? null,
    };
    const wantsMultiple = options.mode === "multiple" || (options.mode === "mixed" && i % 2 === 0);
    const wrong = wantsMultiple ? distractorsFor(c.answer, pool, optionCount - 1, random) : [];
    if (wantsMultiple && wrong.length >= 1) {
      const texts = shuffle([c.answer, ...wrong], random);
      const opts = texts.map((text, n) => ({ id: `o${n + 1}`, text }));
      const correct = opts.find((o) => o.text === c.answer);
      return {
        ...base,
        type: "multiple" as const,
        options: opts,
        correctOptionId: correct?.id ?? null,
        expectedAnswer: null,
      };
    }
    return {
      ...base,
      type: "essay" as const,
      options: [],
      correctOptionId: null,
      expectedAnswer: c.answer,
    };
  });
}
