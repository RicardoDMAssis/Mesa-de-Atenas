/*
 * Nota ⇄ texto para a IA editar a nota aberta. O texto usa as mesmas marcas simples que a IA já
 * usa para criar notas ("## " títulos, "- " listas, "1. " listas numeradas, "> " citação,
 * **negrito**, *itálico*). O que não dá para escrever assim (embeds de plugin, links entre notas,
 * blocos de código…) vira um marcador ⟦n⟧ que volta como estava quando a IA o mantém.
 */

export interface PmNode {
  type: string;
  attrs?: Record<string, unknown>;
  content?: PmNode[];
  marks?: { type: string; attrs?: Record<string, unknown> }[];
  text?: string;
}

export interface AiNoteText {
  text: string;
  /** Nós guardados pelos marcadores: `items[n - 1]` é o ⟦n⟧. */
  items: PmNode[];
}

const TOKEN = /⟦(\d+)⟧/g;
const LIST = new Set(["bulletList", "orderedList"]);

function inlineText(nodes: PmNode[] | undefined, keep: (n: PmNode) => string): string | null {
  let out = "";
  for (const n of nodes ?? []) {
    if (n.type === "hardBreak") out += "\n";
    else if (n.type === "text") {
      const marks = (n.marks ?? []).map((m) => m.type);
      // Marcas que o texto não representa: o trecho inteiro fica guardado como está.
      if (marks.some((m) => m !== "bold" && m !== "italic")) out += keep(n);
      else {
        let t = n.text ?? "";
        if (marks.includes("italic")) t = `*${t}*`;
        if (marks.includes("bold")) t = `**${t}**`;
        out += t;
      }
    } else out += keep(n);
  }
  return out;
}

/** Documento do editor → texto com marcadores. */
export function docToAiText(doc: unknown): AiNoteText {
  const items: PmNode[] = [];
  const keep = (n: PmNode) => {
    items.push(n);
    return `⟦${items.length}⟧`;
  };
  const lines: string[] = [];

  const listItems = (list: PmNode, depth: number) => {
    let i = 1;
    for (const item of list.content ?? []) {
      const prefix = `${"  ".repeat(depth)}${list.type === "orderedList" ? `${i++}.` : "-"} `;
      const [first, ...rest] = item.content ?? [];
      if (first?.type === "paragraph") {
        lines.push(prefix + (inlineText(first.content, keep) ?? "").replace(/\n/g, " "));
      } else lines.push(prefix + (first ? keep(first) : ""));
      for (const child of rest) {
        if (LIST.has(child.type)) listItems(child, depth + 1);
        else lines.push(`${"  ".repeat(depth + 1)}${keep(child)}`);
      }
    }
  };

  const blocks = (nodes: PmNode[], quote: boolean) => {
    for (const node of nodes) {
      const before = lines.length;
      if (node.type === "paragraph") lines.push(inlineText(node.content, keep) ?? "");
      else if (node.type === "heading") {
        const level = node.attrs?.level === 3 ? "###" : "##";
        lines.push(`${level} ${(inlineText(node.content, keep) ?? "").replace(/\n/g, " ")}`);
      } else if (LIST.has(node.type)) listItems(node, 0);
      else if (node.type === "blockquote" && !quote) blocks(node.content ?? [], true);
      else lines.push(keep(node));
      if (quote) {
        for (let i = before; i < lines.length; i++) {
          lines[i] = (lines[i] ?? "")
            .split("\n")
            .map((l) => `> ${l}`)
            .join("\n");
        }
      }
      if (!quote) lines.push("");
    }
  };

  const root = doc as PmNode | null;
  blocks(root?.content ?? [], false);
  return { text: lines.join("\n").trim(), items };
}

// ---------- volta ----------

/** Texto de uma linha → nós de texto (negrito/itálico) e os nós guardados nos marcadores. */
function parseInline(text: string, items: PmNode[], used: Set<number>): PmNode[] {
  const out: PmNode[] = [];
  const pushText = (t: string, marks: string[]) => {
    if (!t) return;
    out.push(
      marks.length
        ? { type: "text", text: t, marks: marks.map((type) => ({ type })) }
        : {
            type: "text",
            text: t,
          },
    );
  };
  const re = /⟦(\d+)⟧|\*\*(.+?)\*\*|\*(?!\s)(.+?)\*/g;
  let cursor = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    pushText(text.slice(cursor, m.index), []);
    cursor = m.index + m[0].length;
    if (m[1]) {
      const n = Number(m[1]);
      const node = items[n - 1];
      if (node && isInline(node)) {
        used.add(n);
        out.push(node);
      }
    } else if (m[2]) {
      const inner = /^\*(.+)\*$/.exec(m[2]);
      pushText(inner?.[1] ?? m[2], inner ? ["bold", "italic"] : ["bold"]);
    } else if (m[3]) pushText(m[3], ["italic"]);
  }
  pushText(text.slice(cursor), []);
  return out;
}

const isInline = (n: PmNode) =>
  n.type === "text" || n.type === "noteLink" || n.type === "hardBreak";

function lineInline(lines: string[], items: PmNode[], used: Set<number>): PmNode[] {
  const out: PmNode[] = [];
  lines.forEach((line, i) => {
    if (i > 0) out.push({ type: "hardBreak" });
    out.push(...parseInline(line, items, used));
  });
  return out;
}

const paragraph = (content: PmNode[]): PmNode =>
  content.length ? { type: "paragraph", content } : { type: "paragraph" };

const BLOCK_TOKEN = /^⟦(\d+)⟧$/;
const LIST_LINE = /^(\s*)([-*•]|\d+[.)])\s+(.*)$/;
const HEADING = /^(#{2,3})\s+(.*)$/;

export interface AiNoteDoc {
  doc: PmNode;
  /** Quantos itens guardados (imagens, embeds, links…) a IA tirou da nota. */
  removed: number;
}

/** Texto (editado pela IA) → documento do editor, devolvendo os itens guardados no lugar. */
export function aiTextToDoc(text: string, items: PmNode[] = []): AiNoteDoc {
  const used = new Set<number>();
  const content: PmNode[] = [];
  let para: string[] = [];
  let quote: string[] = [];
  type Item = { depth: number; ordered: boolean; text: string };
  let list: Item[] = [];

  const flushPara = () => {
    const lines = para.map((l) => l.trimEnd());
    while (lines.length && !lines.at(-1)) lines.pop();
    if (lines.length) content.push(paragraph(lineInline(lines, items, used)));
    para = [];
  };
  const flushQuote = () => {
    if (quote.length) {
      const inner = aiTextToDoc(quote.join("\n"), items);
      // Os marcadores usados dentro da citação contam como mantidos.
      for (const m of quote.join("\n").matchAll(TOKEN)) used.add(Number(m[1]));
      content.push({ type: "blockquote", content: inner.doc.content });
    }
    quote = [];
  };
  const flushList = () => {
    if (!list.length) return;
    const build = (start: number, depth: number): [PmNode, number] => {
      const ordered = list[start]?.ordered ?? false;
      const node: PmNode = { type: ordered ? "orderedList" : "bulletList", content: [] };
      let i = start;
      while (i < list.length) {
        const item = list[i] as Item;
        if (item.depth < depth) break;
        if (item.depth > depth) {
          const [child, next] = build(i, item.depth);
          const last = node.content?.at(-1);
          if (last) last.content?.push(child);
          else node.content?.push({ type: "listItem", content: [paragraph([]), child] });
          i = next;
          continue;
        }
        node.content?.push({
          type: "listItem",
          content: [paragraph(parseInline(item.text, items, used))],
        });
        i++;
      }
      return [node, i];
    };
    let i = 0;
    while (i < list.length) {
      const [node, next] = build(i, list[i]?.depth ?? 0);
      content.push(node);
      i = next;
    }
    list = [];
  };
  const flushAll = () => {
    flushPara();
    flushQuote();
    flushList();
  };

  for (const raw of text.replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw.replace(/\t/g, "  ");
    const trimmed = line.trim();
    if (!trimmed) {
      flushAll();
      continue;
    }
    if (/^>\s?/.test(trimmed)) {
      flushPara();
      flushList();
      quote.push(trimmed.replace(/^>\s?/, ""));
      continue;
    }
    flushQuote();
    const token = BLOCK_TOKEN.exec(trimmed);
    const tokenNode = token ? items[Number(token[1]) - 1] : undefined;
    if (token && tokenNode && !isInline(tokenNode)) {
      flushPara();
      flushList();
      used.add(Number(token[1]));
      content.push(tokenNode);
      continue;
    }
    const heading = HEADING.exec(trimmed);
    if (heading?.[2]?.trim()) {
      flushPara();
      flushList();
      content.push({
        type: "heading",
        attrs: { level: heading[1] === "##" ? 2 : 3 },
        content: parseInline(heading[2].trim(), items, used),
      });
      continue;
    }
    const item = LIST_LINE.exec(line);
    if (item) {
      flushPara();
      list.push({
        depth: Math.floor((item[1] ?? "").length / 2),
        ordered: /\d/.test(item[2] ?? ""),
        text: (item[3] ?? "").trim(),
      });
      continue;
    }
    flushList();
    para.push(line);
  }
  flushAll();

  return {
    doc: { type: "doc", content: content.length ? content : [{ type: "paragraph" }] },
    removed: items.length - used.size,
  };
}

/** Texto sem os marcadores ⟦n⟧ (para criar uma nota nova a partir de uma edição). */
export function stripMarkers(text: string): string {
  return text.replace(TOKEN, "").replace(/[ \t]+\n/g, "\n");
}
