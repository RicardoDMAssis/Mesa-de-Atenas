import {
  type GeneratedQuestion,
  MAX_OPTIONS,
  type QuestionMode,
  validateQuestion,
} from "@estudarella/core";
import type { BatchCardItem } from "@estudarella/plugin-api";
import { type AiMessage, aiChat, aiError, aiStream, parseJson } from "./client";

/*
 * Funções do app com IA (Fase 5): gerar cards de uma nota, explicar a resposta de um card e o
 * chat do mascote (que também pode sugerir uma nota). As instruções ficam aqui, num lugar só.
 */

/** Texto máximo de uma nota enviado à IA (notas maiores são cortadas no fim). */
export const NOTE_LIMIT = 24_000;

const clip = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max)}\n[…texto cortado…]` : text;

// ---------- cards de uma nota ----------

const CARDS_SYSTEM = `Você cria flashcards de estudo em português do Brasil a partir de uma nota.
Regras:
- Cada card cobra UMA ideia importante da nota (definições, causas, diferenças, datas, fórmulas, etapas).
- Frente: pergunta curta e direta. Verso: resposta curta (até 2 frases), sem repetir a pergunta.
- Use só o que está na nota; não invente fatos.
- Quando servir, use um card de lacuna: o texto com a parte a lembrar entre {{c1::…}}.
- Quantidade: de 3 a 20 cards, proporcional ao conteúdo.
Responda só com um JSON, sem texto em volta:
[{"frente":"…","verso":"…"}, {"lacuna":"A {{c1::mitocôndria}} faz a respiração celular."}]`;

interface RawCard {
  frente?: unknown;
  verso?: unknown;
  lacuna?: unknown;
  front?: unknown;
  back?: unknown;
}

/** Converte a resposta da IA em cards válidos (descarta o que vier malformado). */
export function cardsFromAi(text: string): BatchCardItem[] {
  const parsed = parseJson<RawCard[] | { cards?: RawCard[] }>(text);
  const list = Array.isArray(parsed) ? parsed : (parsed?.cards ?? []);
  const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const out: BatchCardItem[] = [];
  for (const raw of list.slice(0, 50)) {
    const cloze = str(raw?.lacuna);
    if (/\{\{c\d+::.+?\}\}/.test(cloze)) {
      out.push({ cloze: cloze.slice(0, 5000) });
      continue;
    }
    const front = str(raw?.frente) || str(raw?.front);
    const back = str(raw?.verso) || str(raw?.back);
    if (front && back) out.push({ front: front.slice(0, 2000), back: back.slice(0, 5000) });
  }
  return out;
}

export async function generateCards(
  title: string,
  text: string,
  signal?: AbortSignal,
): Promise<BatchCardItem[]> {
  const { text: answer } = await aiChat({
    feature: "Gerar cards",
    messages: [
      { role: "system", content: CARDS_SYSTEM },
      {
        role: "user",
        content: `Título: ${title || "Sem título"}\n\nNota:\n${clip(text, NOTE_LIMIT)}`,
      },
    ],
    maxTokens: 6000,
    signal,
  });
  const cards = cardsFromAi(answer);
  if (cards.length === 0) throw aiError("provider", "a IA não devolveu cards válidos");
  return cards;
}

// ---------- explicar a resposta ----------

const EXPLAIN_SYSTEM = `Você é um professor paciente. Explique, em português do Brasil, por que a resposta do flashcard está certa.
- Até 120 palavras, em texto simples (sem markdown, sem títulos).
- Dê a ideia central, um exemplo ou analogia curta e, se houver, uma dica para lembrar.
- Se a resposta do card parecer errada ou incompleta, diga isso com cuidado.`;

export async function explainCard(front: string, back: string, signal?: AbortSignal) {
  const { text } = await aiChat({
    feature: "Explicar resposta",
    messages: [
      { role: "system", content: EXPLAIN_SYSTEM },
      { role: "user", content: `Frente: ${clip(front, 4000)}\nResposta: ${clip(back, 4000)}` },
    ],
    maxTokens: 1500,
    signal,
  });
  return text.replace(/\*\*(.+?)\*\*/g, "$1").trim();
}

// ---------- chat do mascote ----------

export interface ChatTurn {
  role: "user" | "assistant";
  text: string;
}

/** O que o mascote sabe do estudo agora (só vai junto quando o usuário pede). */
export interface StudyContext {
  /** Nota aberta, incluída pelo estudante (texto com marcadores ⟦n⟧, ver `notes/aiText`). */
  note?: { title: string; text: string } | null;
  /** Há uma nota aberta, mas o estudante não a incluiu (o mascote não vê o texto). */
  noteOpen?: boolean;
  subject?: string | null;
}

export function mascotSystem(name: string, context: StudyContext): string {
  const parts = [
    `Você é ${name}, o mascote do Estudarella, um app de estudos. Fale em português do Brasil, de forma simpática, clara e curta (até 150 palavras, salvo se pedirem mais).`,
    "Tire dúvidas gerais e sobre a matéria do estudante. Explique como um bom professor: ideia central, exemplo, e confira se fez sentido. Não invente fatos; se não souber, diga.",
    'Se o estudante pedir para você CRIAR ou ESCREVER uma nota (resumo, fichamento, lista), responda com uma frase curta e, depois, a nota entre as marcas <nota titulo="Título da nota"> e </nota>. Dentro da nota use texto simples: "## " para títulos, "- " para listas e linha em branco entre parágrafos. Só crie nota quando pedirem.',
    "Formato: markdown simples quando ajudar (listas, **negrito**, títulos curtos com ##, tabelas pequenas). Nada de HTML.",
    `Trechos entre "${APP_NOTE_MARK}" e "]" no histórico foram escritos pelo app, não por você: nunca os escreva.`,
  ];
  if (context.subject) parts.push(`Matéria do estudante agora: ${context.subject}.`);
  if (context.note) {
    parts.push(
      `O estudante incluiu a nota aberta. Título: ${context.note.title || "Sem título"}.\nTexto da nota:\n${clip(context.note.text, NOTE_LIMIT)}`,
      [
        "Se o estudante pedir para mudar a nota aberta, ela é alterada assim (ele confere antes de aplicar):",
        `- Mudança pontual (CORRIGIR um erro, COMPLETAR ou TROCAR um trecho, ACRESCENTAR um item): NÃO reescreva a nota. Responda com uma frase curta e, depois, só as alterações entre <alteracoes titulo="Título"> e </alteracoes>, cada uma como <trocar>trecho atual</trocar><por>trecho novo</por>. O trecho de <trocar> é copiado da nota exatamente como está, em linhas inteiras, e precisa aparecer nela uma vez só. Para acrescentar, troque a linha vizinha por ela mesma mais o texto novo; para apagar, deixe <por></por> vazio.`,
        '- Mudança na maior parte da nota (REESCREVER, RESUMIR, ORGANIZAR, traduzir): responda com uma frase curta e, depois, a nota INTEIRA já alterada entre <nota alvo="atual" titulo="Título"> e </nota>.',
        'Nos dois casos, mantenha o que não foi pedido para mudar, com as mesmas marcas (## títulos, - listas, 1. listas numeradas, > citação, **negrito**, *itálico*). Os marcadores ⟦1⟧, ⟦2⟧… são imagens, embeds e links da nota: mantenha-os onde devem ficar e só tire um se pedirem. Se pedirem uma nota NOVA, use <nota titulo="…"> sem alvo.',
      ].join("\n"),
    );
  } else if (context.noteOpen) {
    parts.push(
      "Há uma nota aberta na tela, mas você não vê o texto dela. Se o estudante pedir para mudar essa nota, peça que marque “Incluir a nota aberta” embaixo da conversa e repita o pedido.",
    );
  }
  return parts.join("\n\n");
}

// ---------- alterações pontuais na nota aberta ----------

const EDITS_RE = /<alteracoes((?:\s+\w+="[^"]*")*)\s*>([\s\S]*?)(?:<\/alteracoes>|$)/i;

const attrsOf = (raw: string | undefined) =>
  Object.fromEntries(
    [...(raw ?? "").matchAll(/(\w+)="([^"]*)"/g)].map((m) => [m[1]?.toLowerCase(), m[2]]),
  );

export interface NoteEdits {
  title: string;
  pairs: { from: string; to: string }[];
}

/** Separa as alterações (`<alteracoes>`) do resto da resposta. */
export function parseEdits(answer: string): { text: string; edits: NoteEdits | null } {
  const match = answer.match(EDITS_RE);
  if (!match) return { text: answer.replace(/<alter[^>]*$/i, "").trim(), edits: null };
  // Tira só uma quebra de linha das pontas (a que vem logo depois/antes da marca).
  const edge = (t: string) => t.replace(/^\r?\n/, "").replace(/\r?\n$/, "");
  const pairs = [
    ...(match[2] ?? "").matchAll(/<trocar>([\s\S]*?)<\/trocar>\s*<por>([\s\S]*?)<\/por>/gi),
  ].map((m) => ({ from: edge(m[1] ?? ""), to: edge(m[2] ?? "") }));
  return {
    text: answer.replace(match[0], "").trim(),
    edits: { title: (attrsOf(match[1]).titulo ?? "").trim(), pairs },
  };
}

/** Troca `from` por `to` se `from` aparecer uma vez só; senão, `null`. */
function replaceOnce(text: string, from: string, to: string): string | null {
  if (!from.trim()) return null;
  const at = text.indexOf(from);
  if (at >= 0) {
    if (text.indexOf(from, at + 1) >= 0) return null;
    return text.slice(0, at) + to + text.slice(at + from.length);
  }
  // A IA às vezes muda espaços: compara linhas inteiras, sem espaços sobrando.
  const norm = (line: string) => line.trim().replace(/\s+/g, " ");
  const lines = text.split("\n");
  const want = from.trim().split("\n").map(norm);
  const hits: number[] = [];
  for (let i = 0; i + want.length <= lines.length; i++) {
    if (want.every((w, j) => norm(lines[i + j] ?? "") === w)) hits.push(i);
  }
  if (hits.length !== 1) return null;
  const i = hits[0] as number;
  return [
    ...lines.slice(0, i),
    ...(to ? to.split("\n") : []),
    ...lines.slice(i + want.length),
  ].join("\n");
}

/**
 * Aplica as alterações ao texto da nota, em ordem. Devolve `null` se algum trecho não for
 * achado (ou aparecer mais de uma vez): aí a nota inteira é pedida de novo.
 */
export function applyEdits(original: string, pairs: NoteEdits["pairs"]): string | null {
  if (pairs.length === 0) return null;
  let text = original;
  for (const { from, to } of pairs) {
    const next = replaceOnce(text, from, to);
    if (next === null) return null;
    text = next;
  }
  return text.replace(/\n{3,}/g, "\n\n").trim();
}

/** Separa a nota pedida (se houver) do resto da resposta. */
export function splitNote(raw: string): {
  text: string;
  note: { title: string; text: string; edit?: boolean } | null;
} {
  // Alterações pontuais não aparecem na conversa (viram a nota alterada em `mascotReply`).
  const answer = parseEdits(raw).text;
  const match = answer.match(/<nota((?:\s+\w+="[^"]*")*)\s*>([\s\S]*?)(?:<\/nota>|$)/i);
  if (!match) {
    // A marca ainda chegando (resposta em andamento): não mostra o pedaço "<nota alvo=…".
    return { text: answer.replace(/<nota[^>]*$/i, "").trim(), note: null };
  }
  const attrs = attrsOf(match[1]);
  const edit = attrs.alvo === "atual";
  const body = (match[2] ?? "").trim();
  const rest = answer.replace(match[0], "").trim();
  return {
    text:
      rest ||
      (edit
        ? "Preparei a nota alterada. Confira antes de aplicar."
        : "Preparei a nota. Confira antes de criar."),
    note: body
      ? { title: (attrs.titulo ?? "").trim(), text: body, ...(edit ? { edit } : {}) }
      : null,
  };
}

const APP_NOTE_MARK = "[Registro do app:";

/**
 * No histórico, a nota que o mascote entregou vira um lembrete curto: o texto dela não volta a
 * ser enviado (economiza tokens), mas a IA sabe que entregou e qual era.
 */
export function noteReminder(note: { title: string; noteId?: string }): string {
  const what = note.noteId ? "a versão alterada da nota aberta" : "uma nota nova";
  return `${APP_NOTE_MARK} nesta resposta você entregou ${what}, "${note.title || "Sem título"}"; o texto dela não está aqui.]`;
}

/** Histórico enviado: as últimas trocas (o suficiente para manter o assunto). */
const HISTORY = 12;

export async function mascotReply(
  name: string,
  history: ChatTurn[],
  context: StudyContext,
  options: { signal?: AbortSignal; onText?: (partial: ReturnType<typeof splitNote>) => void } = {},
) {
  const messages: AiMessage[] = [
    { role: "system", content: mascotSystem(name, context) },
    ...history.slice(-HISTORY).map((t) => ({ role: t.role, content: clip(t.text, 8000) })),
  ];
  const request = {
    messages,
    maxTokens: 3000,
    temperature: 0.5,
    signal: options.signal,
    feature: "Conversa",
  };
  const { text } = options.onText
    ? await aiStream(request, (partial) => options.onText?.(splitNote(partial)))
    : await aiChat(request);
  const { text: said, edits } = parseEdits(text);
  if (!edits || !context.note) return splitNote(text);

  const reply = said || "Preparei as alterações. Confira antes de aplicar.";
  const applied = applyEdits(context.note.text, edits.pairs);
  if (applied !== null) {
    return {
      text: reply,
      note: { title: edits.title || context.note.title, text: applied, edit: true },
    };
  }
  // Algum trecho não bateu com a nota: pede a nota inteira (só neste caso, que é o mais caro).
  const again = await aiChat({
    ...request,
    maxTokens: 8000,
    messages: [
      ...messages,
      { role: "assistant", content: text },
      {
        role: "user",
        content:
          'O app não achou na nota um dos trechos de <trocar>. Responda só com a nota INTEIRA já alterada, entre <nota alvo="atual" titulo="Título"> e </nota>.',
      },
    ],
  });
  const full = splitNote(again.text).note;
  if (!full) {
    return {
      text: `${reply}\n\n*(Não consegui preparar a alteração. Peça de novo, por favor.)*`,
      note: null,
    };
  }
  return { text: reply, note: { ...full, title: full.title || context.note.title, edit: true } };
}

// ---------- provas ----------

export type ExamDifficulty = "facil" | "media" | "dificil";

export interface ExamRequest {
  /** Material de onde as questões saem (notas, cards); vazio = só o tema. */
  sources: { title: string; text: string }[];
  /** Tema livre (quando não há material, ou para focar o material). */
  theme?: string;
  count: number;
  mode: QuestionMode;
  difficulty: ExamDifficulty;
  /** Alternativas por questão de múltipla escolha. */
  optionCount: number;
  /** Enunciados que a prova já tem (ao acrescentar questões), para a IA não repetir. */
  avoid?: string[];
}

/** Questões por pedido à IA (provas maiores são geradas em partes). */
export const EXAM_CHUNK = 10;
export const EXAM_MAX_QUESTIONS = 30;

const DIFFICULTY: Record<ExamDifficulty, string> = {
  facil: "fácil (lembrar definições e fatos centrais)",
  media: "média (entender e relacionar ideias)",
  dificil: "difícil (aplicar, comparar e analisar casos)",
};

const MODE: Record<QuestionMode, string> = {
  multiple: "só de múltipla escolha",
  essay: "só dissertativas",
  mixed: "metade de múltipla escolha e metade dissertativas",
};

/**
 * Instruções da prova. Não dependem da parte que está sendo pedida (a quantidade vai no fim da
 * mensagem): assim o começo do pedido é igual em todas as partes e o provedor reaproveita do
 * cache (mais barato e mais rápido).
 */
export function examSystem(req: ExamRequest): string {
  return `Você é um professor que prepara provas em português do Brasil.
As questões são ${MODE[req.mode]}, de dificuldade ${DIFFICULTY[req.difficulty]}; a quantidade vem no fim do pedido.
Regras:
- ${req.sources.length ? "Use só o que está no material; não invente fatos." : "Use conhecimento correto e consolidado sobre o tema."}
- Cada questão cobra uma ideia importante; não repita assunto entre questões.
- Múltipla escolha: exatamente ${req.optionCount} alternativas, só UMA correta; as erradas devem ser plausíveis e de tamanho parecido com a certa. Nada de "todas as anteriores", "nenhuma das anteriores" ou negação dupla.
- Dissertativa: enunciado que peça explicação curta; "resposta" é a resposta esperada (até 4 frases), com os pontos que uma boa resposta deve ter.
- "explicacao": por que a resposta está certa, em até 2 frases.
Responda só com um JSON, sem texto em volta:
[{"tipo":"multipla","enunciado":"…","alternativas":["…","…"],"correta":0,"explicacao":"…"},
 {"tipo":"dissertativa","enunciado":"…","resposta":"…","explicacao":"…"}]
"correta" é a posição da alternativa certa, começando em 0.`;
}

interface RawQuestion {
  tipo?: unknown;
  type?: unknown;
  enunciado?: unknown;
  pergunta?: unknown;
  alternativas?: unknown;
  correta?: unknown;
  resposta?: unknown;
  explicacao?: unknown;
}

/** Objetos completos de um JSON cortado no meio (resposta longa que acabou antes da hora). */
export function salvageObjects(text: string): unknown[] {
  const out: unknown[] = [];
  const start = text.indexOf("[");
  if (start < 0) return out;
  let depth = 0;
  let begin = -1;
  let inString = false;
  let escaped = false;
  for (let i = start + 1; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "{") {
      if (depth === 0) begin = i;
      depth++;
    } else if (ch === "}") {
      depth--;
      if (depth === 0 && begin >= 0) {
        try {
          out.push(JSON.parse(text.slice(begin, i + 1)));
        } catch {
          // objeto malformado: ignora
        }
        begin = -1;
      }
    }
  }
  return out;
}

function correctIndex(raw: unknown, options: string[]): number {
  if (typeof raw === "number" && Number.isInteger(raw)) return raw;
  if (typeof raw === "string") {
    const s = raw.trim();
    if (/^\d+$/.test(s)) return Number(s);
    if (/^[a-fA-F]\)?$/.test(s)) return s.toLowerCase().charCodeAt(0) - 97;
    return options.findIndex((o) => o.toLowerCase() === s.toLowerCase());
  }
  return -1;
}

/** Converte a resposta da IA em questões válidas (descarta o que vier malformado). */
export function examFromAi(text: string, noteId: string | null = null): GeneratedQuestion[] {
  const parsed = parseJson<RawQuestion[] | { questoes?: RawQuestion[] }>(text);
  const list = (
    Array.isArray(parsed) ? parsed : (parsed?.questoes ?? salvageObjects(text))
  ) as RawQuestion[];
  const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
  const out: GeneratedQuestion[] = [];
  for (const raw of list.slice(0, EXAM_MAX_QUESTIONS * 2)) {
    if (!raw || typeof raw !== "object") continue;
    const kind = str(raw.tipo ?? raw.type, 40).toLowerCase();
    const prompt = str(raw.enunciado ?? raw.pergunta, 3000);
    const explanation = str(raw.explicacao, 2000) || null;
    const base = {
      prompt,
      points: 1,
      imageAssetId: null,
      explanation,
      sourceCardId: null,
      sourceNoteId: noteId,
    };
    let question: GeneratedQuestion;
    if (Array.isArray(raw.alternativas) && !kind.startsWith("dissert")) {
      const texts = raw.alternativas.map((a) => str(a, 1000)).slice(0, MAX_OPTIONS);
      const index = correctIndex(raw.correta, texts);
      const options = texts.map((t, i) => ({ id: `o${i + 1}`, text: t }));
      question = {
        ...base,
        type: "multiple",
        options,
        correctOptionId: options[index]?.id ?? null,
        expectedAnswer: null,
      };
    } else {
      question = {
        ...base,
        type: "essay",
        options: [],
        correctOptionId: null,
        expectedAnswer: str(raw.resposta, 4000),
      };
    }
    if (validateQuestion(question).length === 0) out.push(question);
  }
  return out;
}

const examMaterial = (req: ExamRequest) => {
  const per = Math.floor(NOTE_LIMIT / Math.max(1, req.sources.length));
  const parts = req.sources.map(
    (s) => `## ${s.title || "Sem título"}\n${clip(s.text, Math.max(2000, per))}`,
  );
  return clip(parts.join("\n\n"), NOTE_LIMIT);
};

/**
 * Mensagens de uma parte da prova. O que se repete entre as partes vem primeiro e igual
 * (instruções, material, tema); o que muda (quantidade, questões já feitas) fica no fim.
 */
export function examMessages(
  req: ExamRequest,
  material: string,
  count: number,
  existing: string[],
): AiMessage[] {
  const parts = [
    material ? `Material:\n${material}` : "",
    req.theme?.trim() ? `${material ? "Foco" : "Tema"}: ${req.theme.trim()}` : "",
    `Pedido: crie ${count} ${count === 1 ? "questão" : "questões"}.`,
    existing.length
      ? `Já existem estas questões; não repita os assuntos:\n${existing.map((p) => `- ${p.slice(0, 160)}`).join("\n")}`
      : "",
  ];
  return [
    { role: "system", content: examSystem(req) },
    { role: "user", content: parts.filter(Boolean).join("\n\n") },
  ];
}

/**
 * Gera as questões de uma prova. Pedidos grandes vão em partes de `EXAM_CHUNK`, avisando quais
 * enunciados já saíram para a IA não repetir. `onProgress` recebe quantas já existem.
 */
export async function generateExam(
  req: ExamRequest,
  options: {
    signal?: AbortSignal;
    onProgress?: (done: number) => void;
    noteId?: string | null;
  } = {},
): Promise<GeneratedQuestion[]> {
  const total = Math.min(EXAM_MAX_QUESTIONS, Math.max(1, Math.round(req.count)));
  const material = req.sources.length ? examMaterial(req) : "";
  const questions: GeneratedQuestion[] = [];
  let failures = 0;
  while (questions.length < total && failures < 2) {
    const count = Math.min(EXAM_CHUNK, total - questions.length);
    const existing = [...(req.avoid ?? []).slice(0, 60), ...questions.map((q) => q.prompt)];
    const { text } = await aiChat({
      feature: "Gerar prova",
      messages: examMessages(req, material, count, existing),
      maxTokens: 8000,
      temperature: 0.4,
      signal: options.signal,
    });
    const got = examFromAi(text, options.noteId ?? null).slice(0, count);
    if (got.length === 0) failures++;
    questions.push(...got);
    options.onProgress?.(questions.length);
  }
  if (questions.length === 0) throw aiError("provider", "a IA não devolveu questões válidas");
  return questions;
}

// ---------- corrigir dissertativa ----------

const GRADE_SYSTEM = `Você corrige questões dissertativas de forma justa e encorajadora, em português do Brasil.
Compare a resposta do estudante com a resposta esperada. Aceite palavras diferentes com o mesmo sentido; não exija a redação exata.
Responda só com um JSON: {"nota":0.0,"comentario":"…","faltou":"…"}
- "nota": de 0 a 1 (1 = completa e correta; 0,5 = parcialmente certa; 0 = errada ou fora do assunto).
- "comentario": até 2 frases, dirigidas ao estudante.
- "faltou": o que faltou ou estava errado (vazio se nada).`;

export interface EssayGrade {
  fraction: number;
  comment: string;
  missing: string;
}

export function gradeFromAi(text: string): EssayGrade | null {
  const raw = parseJson<{ nota?: unknown; comentario?: unknown; faltou?: unknown }>(text);
  if (!raw || typeof raw !== "object") return null;
  const n = typeof raw.nota === "string" ? Number(raw.nota.replace(",", ".")) : raw.nota;
  if (typeof n !== "number" || Number.isNaN(n)) return null;
  // Algumas IAs respondem de 0 a 10 mesmo pedindo 0 a 1.
  const fraction = Math.min(1, Math.max(0, n > 1 ? n / 10 : n));
  const str = (v: unknown) => (typeof v === "string" ? v.trim().slice(0, 1000) : "");
  return {
    fraction: Math.round(fraction * 100) / 100,
    comment: str(raw.comentario),
    missing: str(raw.faltou),
  };
}

export async function gradeEssay(
  input: { prompt: string; expected: string; answer: string },
  signal?: AbortSignal,
): Promise<EssayGrade> {
  const { text } = await aiChat({
    feature: "Corrigir dissertativa",
    messages: [
      { role: "system", content: GRADE_SYSTEM },
      {
        role: "user",
        content: `Questão: ${clip(input.prompt, 4000)}\n\nResposta esperada: ${clip(input.expected, 4000)}\n\nResposta do estudante: ${clip(input.answer, 6000)}`,
      },
    ],
    maxTokens: 1500,
    temperature: 0.2,
    signal,
  });
  const grade = gradeFromAi(text);
  if (!grade) throw aiError("provider", "a IA não devolveu uma correção válida");
  return grade;
}
