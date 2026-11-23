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
  ];
  if (context.subject) parts.push(`Matéria do estudante agora: ${context.subject}.`);
  if (context.note) {
    parts.push(
      `O estudante incluiu a nota aberta. Título: ${context.note.title || "Sem título"}.\nTexto da nota:\n${clip(context.note.text, NOTE_LIMIT)}`,
      'Se o estudante pedir para MUDAR, CORRIGIR, COMPLETAR, REESCREVER, RESUMIR ou ORGANIZAR a nota aberta, responda com uma frase curta dizendo o que mudou e, depois, a nota INTEIRA já alterada entre <nota alvo="atual" titulo="Título"> e </nota> (ele confere antes de aplicar). Mantenha o que não foi pedido para mudar, com as mesmas marcas (## títulos, - listas, 1. listas numeradas, > citação, **negrito**, *itálico*). Os marcadores ⟦1⟧, ⟦2⟧… são imagens, embeds e links da nota: copie-os exatamente onde devem ficar e só tire um se pedirem. Se pedirem uma nota NOVA, use <nota titulo="…"> sem alvo.',
    );
  } else if (context.noteOpen) {
    parts.push(
      "Há uma nota aberta na tela, mas você não vê o texto dela. Se o estudante pedir para mudar essa nota, peça que marque “Incluir a nota aberta” embaixo da conversa e repita o pedido.",
    );
  }
  return parts.join("\n\n");
}

/** Separa a nota pedida (se houver) do resto da resposta. */
export function splitNote(answer: string): {
  text: string;
  note: { title: string; text: string; edit?: boolean } | null;
} {
  const match = answer.match(/<nota((?:\s+\w+="[^"]*")*)\s*>([\s\S]*?)(?:<\/nota>|$)/i);
  if (!match) {
    // A marca ainda chegando (resposta em andamento): não mostra o pedaço "<nota alvo=…".
    return { text: answer.replace(/<nota[^>]*$/i, "").trim(), note: null };
  }
  const attrs = Object.fromEntries(
    [...(match[1] ?? "").matchAll(/(\w+)="([^"]*)"/g)].map((m) => [m[1]?.toLowerCase(), m[2]]),
  );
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
  const request = { messages, maxTokens: 3000, temperature: 0.5, signal: options.signal };
  const { text } = options.onText
    ? await aiStream(request, (partial) => options.onText?.(splitNote(partial)))
    : await aiChat(request);
  return splitNote(text);
}
