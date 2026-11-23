import type { NoteDocNode } from "@estudarella/plugin-sdk";

/*
 * O documento do editor (JSON do TipTap) vira uma lista simples de blocos com trechos de texto
 * formatados. O DOCX e o PDF são gerados a partir dela, então os dois saem iguais.
 */

export interface Run {
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  code?: boolean;
  /** Endereço do link (só http/https/mailto). */
  link?: string;
}

export type Block =
  | { kind: "heading"; level: 1 | 2 | 3; runs: Run[] }
  | { kind: "paragraph"; runs: Run[]; quote?: boolean }
  | {
      kind: "item";
      runs: Run[];
      depth: number;
      /** Número do item (lista numerada) ou `null` (lista com marcadores). */
      number: number | null;
      /** Identifica a lista numerada (cada uma recomeça a contagem). */
      list: number;
      quote?: boolean;
    }
  | { kind: "code"; text: string }
  | { kind: "rule" }
  /** Bloco de plugin (modelo 3D, foto…): no arquivo, só o rótulo. */
  | { kind: "embed"; label: string };

const SAFE_LINK = /^(https?:|mailto:)/i;

function runsOf(nodes: NoteDocNode[] | undefined): Run[] {
  const runs: Run[] = [];
  for (const node of nodes ?? []) {
    if (node.type === "hardBreak") runs.push({ text: "\n" });
    else if (node.type === "text") {
      const run: Run = { text: node.text ?? "" };
      for (const mark of node.marks ?? []) {
        if (mark.type === "bold") run.bold = true;
        else if (mark.type === "italic") run.italic = true;
        else if (mark.type === "underline") run.underline = true;
        else if (mark.type === "strike") run.strike = true;
        else if (mark.type === "code") run.code = true;
        else if (mark.type === "link") {
          const href = String(mark.attrs?.href ?? "");
          if (SAFE_LINK.test(href)) run.link = href;
        }
      }
      if (run.text) runs.push(run);
    } else if (node.type === "noteLink") {
      // Link para outra nota: no arquivo, só o texto mostrado.
      const text = String(node.attrs?.text || node.attrs?.label || "");
      if (text) runs.push({ text, italic: true });
    } else {
      const text = textOf(node);
      if (text) runs.push({ text });
    }
  }
  return merge(runs);
}

/** Junta trechos vizinhos com a mesma formatação. */
function merge(runs: Run[]): Run[] {
  const out: Run[] = [];
  const same = (a: Run, b: Run) =>
    a.bold === b.bold &&
    a.italic === b.italic &&
    a.underline === b.underline &&
    a.strike === b.strike &&
    a.code === b.code &&
    a.link === b.link;
  for (const run of runs) {
    const last = out.at(-1);
    if (last && same(last, run)) last.text += run.text;
    else out.push({ ...run });
  }
  return out;
}

function textOf(node: NoteDocNode): string {
  if (node.type === "text") return node.text ?? "";
  if (node.type === "hardBreak") return "\n";
  return (node.content ?? []).map(textOf).join(node.type === "doc" ? "\n" : "");
}

export function toBlocks(doc: NoteDocNode | null | undefined): Block[] {
  const blocks: Block[] = [];
  let lists = 0;

  const list = (node: NoteDocNode, depth: number, quote: boolean) => {
    const ordered = node.type === "orderedList";
    const id = ++lists;
    let n = ordered ? Number(node.attrs?.start ?? 1) || 1 : 0;
    for (const item of node.content ?? []) {
      let first = true;
      for (const child of item.content ?? []) {
        if (child.type === "bulletList" || child.type === "orderedList") {
          list(child, depth + 1, quote);
        } else if (first) {
          blocks.push({
            kind: "item",
            runs: runsOf(child.content),
            depth,
            number: ordered ? n : null,
            list: id,
            ...(quote ? { quote } : {}),
          });
          first = false;
        } else {
          // Parágrafo a mais dentro do mesmo item: continua recuado, sem marcador.
          blocks.push({
            kind: "paragraph",
            runs: runsOf(child.content),
            ...(quote ? { quote } : {}),
          });
        }
      }
      if (first) {
        blocks.push({ kind: "item", runs: [], depth, number: ordered ? n : null, list: id });
      }
      if (ordered) n++;
    }
  };

  const walk = (nodes: NoteDocNode[], quote: boolean) => {
    for (const node of nodes) {
      switch (node.type) {
        case "heading": {
          const level = Number(node.attrs?.level ?? 2);
          blocks.push({
            kind: "heading",
            level: level <= 1 ? 1 : level === 2 ? 2 : 3,
            runs: runsOf(node.content),
          });
          break;
        }
        case "paragraph":
          blocks.push({
            kind: "paragraph",
            runs: runsOf(node.content),
            ...(quote ? { quote } : {}),
          });
          break;
        case "bulletList":
        case "orderedList":
          list(node, 0, quote);
          break;
        case "blockquote":
          walk(node.content ?? [], true);
          break;
        case "codeBlock":
          blocks.push({ kind: "code", text: textOf(node) });
          break;
        case "horizontalRule":
          blocks.push({ kind: "rule" });
          break;
        case "pluginEmbed":
          blocks.push({ kind: "embed", label: String(node.attrs?.label ?? "Bloco de plugin") });
          break;
        default: {
          // Tipo desconhecido (de uma versão futura do editor): mantém pelo menos o texto.
          const text = textOf(node);
          if (text.trim()) blocks.push({ kind: "paragraph", runs: [{ text }] });
        }
      }
    }
  };

  walk(doc?.content ?? [], false);
  // Parágrafos vazios no fim não viram páginas em branco.
  while (blocks.length && isEmpty(blocks.at(-1) as Block)) blocks.pop();
  return blocks;
}

const isEmpty = (b: Block) => b.kind === "paragraph" && b.runs.every((r) => !r.text.trim());

/** Nome de arquivo a partir do título da nota. */
export function fileNameFor(title: string, ext: "docx" | "pdf"): string {
  const base =
    title
      // biome-ignore lint/suspicious/noControlCharactersInRegex: tira/procura caracteres de controle
      .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 80) || "Nota";
  return `${base}.${ext}`;
}
