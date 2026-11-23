import { Browser } from "@capacitor/browser";
import { Capacitor } from "@capacitor/core";
import type { ReactNode } from "react";

/*
 * Markdown das respostas da IA, num subconjunto seguro: nunca interpreta HTML (tudo vira texto).
 * Blocos: títulos (#, ##, ###), listas (-, *, •, 1.), citação (>), código (```), tabela (| a | b |)
 * e parágrafos. Dentro da linha: **negrito**, *itálico*, `código` e [link](https://…).
 */

export type Block =
  | { kind: "heading"; level: 1 | 2 | 3; text: string }
  | { kind: "paragraph"; text: string }
  | { kind: "list"; ordered: boolean; items: string[] }
  | { kind: "quote"; text: string }
  | { kind: "code"; text: string }
  | { kind: "table"; rows: string[][] };

const BULLET = /^\s*[-*•]\s+(.*)$/;
const ORDERED = /^\s*\d{1,3}[.)]\s+(.*)$/;
const HEADING = /^(#{1,6})\s+(.*)$/;
const TABLE_ROW = /^\s*\|.*\|\s*$/;
const TABLE_RULE = /^\s*\|?[\s:|-]+\|?\s*$/;

export function parseMarkdown(text: string): Block[] {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? "";
    if (!line.trim()) {
      i++;
      continue;
    }
    if (line.trim().startsWith("```")) {
      const code: string[] = [];
      i++;
      while (i < lines.length && !(lines[i] ?? "").trim().startsWith("```"))
        code.push(lines[i++] ?? "");
      i++; // fecha (ou fim do texto, se ainda chegando)
      blocks.push({ kind: "code", text: code.join("\n") });
      continue;
    }
    const heading = HEADING.exec(line.trim());
    if (heading) {
      const level = Math.min(3, heading[1]?.length ?? 1) as 1 | 2 | 3;
      blocks.push({ kind: "heading", level, text: heading[2] ?? "" });
      i++;
      continue;
    }
    if (TABLE_ROW.test(line) && TABLE_RULE.test(lines[i + 1] ?? "")) {
      const rows: string[][] = [];
      const cells = (l: string) =>
        l
          .trim()
          .replace(/^\|/, "")
          .replace(/\|$/, "")
          .split("|")
          .map((c) => c.trim());
      rows.push(cells(line));
      i += 2;
      while (i < lines.length && TABLE_ROW.test(lines[i] ?? "")) rows.push(cells(lines[i++] ?? ""));
      blocks.push({ kind: "table", rows });
      continue;
    }
    const ordered = ORDERED.test(line);
    if (BULLET.test(line) || ordered) {
      const pattern = ordered ? ORDERED : BULLET;
      const items: string[] = [];
      while (i < lines.length && pattern.test(lines[i] ?? "")) {
        items.push(pattern.exec(lines[i] ?? "")?.[1] ?? "");
        i++;
        // Continuação do item (linha recuada que não é outro item).
        while (
          i < lines.length &&
          /^\s{2,}\S/.test(lines[i] ?? "") &&
          !BULLET.test(lines[i] ?? "") &&
          !ORDERED.test(lines[i] ?? "")
        ) {
          items[items.length - 1] += ` ${(lines[i++] ?? "").trim()}`;
        }
      }
      blocks.push({ kind: "list", ordered, items });
      continue;
    }
    if (line.trim().startsWith(">")) {
      const quote: string[] = [];
      while (i < lines.length && (lines[i] ?? "").trim().startsWith(">")) {
        quote.push((lines[i++] ?? "").trim().replace(/^>\s?/, ""));
      }
      blocks.push({ kind: "quote", text: quote.join("\n") });
      continue;
    }
    const paragraph: string[] = [];
    while (
      i < lines.length &&
      (lines[i] ?? "").trim() &&
      !HEADING.test((lines[i] ?? "").trim()) &&
      !BULLET.test(lines[i] ?? "") &&
      !ORDERED.test(lines[i] ?? "") &&
      !(lines[i] ?? "").trim().startsWith("```") &&
      !(lines[i] ?? "").trim().startsWith(">")
    ) {
      paragraph.push(lines[i++] ?? "");
    }
    blocks.push({ kind: "paragraph", text: paragraph.join("\n") });
  }
  return blocks;
}

export type Inline =
  | { kind: "text"; text: string }
  | { kind: "bold" | "italic" | "code"; text: string }
  | { kind: "link"; text: string; href: string };

const INLINE =
  /(\*\*(.+?)\*\*|`([^`]+)`|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|(?<![\w*])\*(?!\s)(.+?)(?<!\s)\*(?![\w*])|(?<!\w)_(?!\s)(.+?)(?<!\s)_(?!\w))/g;

export function parseInline(text: string): Inline[] {
  const out: Inline[] = [];
  let last = 0;
  for (const m of text.matchAll(INLINE)) {
    const at = m.index ?? 0;
    if (at > last) out.push({ kind: "text", text: text.slice(last, at) });
    if (m[2] !== undefined) out.push({ kind: "bold", text: m[2] });
    else if (m[3] !== undefined) out.push({ kind: "code", text: m[3] });
    else if (m[4] !== undefined && m[5]) out.push({ kind: "link", text: m[4], href: m[5] });
    else out.push({ kind: "italic", text: m[6] ?? m[7] ?? "" });
    last = at + m[0].length;
  }
  if (last < text.length) out.push({ kind: "text", text: text.slice(last) });
  return out;
}

/** Texto sem marcações (para copiar, ler em voz alta e guardar como nota). */
export function plainOf(text: string): string {
  return parseMarkdown(text)
    .map((b) => {
      const flat = (s: string) =>
        parseInline(s)
          .map((p) => p.text)
          .join("");
      if (b.kind === "list")
        return b.items.map((x, i) => `${b.ordered ? `${i + 1}.` : "-"} ${flat(x)}`).join("\n");
      if (b.kind === "table") return b.rows.map((r) => r.map(flat).join(" | ")).join("\n");
      if (b.kind === "code") return b.text;
      return flat(b.text);
    })
    .join("\n\n");
}

/** Converte para o texto aceito pela tela "Criar nota" (## títulos, - listas). */
export function noteTextOf(text: string): string {
  return parseMarkdown(text)
    .map((b) => {
      const flat = (s: string) =>
        parseInline(s)
          .map((p) => p.text)
          .join("");
      if (b.kind === "heading") return `${b.level === 3 ? "###" : "##"} ${flat(b.text)}`;
      if (b.kind === "list")
        return b.items
          .map((x, i) => (b.ordered ? `${i + 1}. ${flat(x)}` : `- ${flat(x)}`))
          .join("\n");
      if (b.kind === "table") return b.rows.map((r) => r.map(flat).join(" | ")).join("\n");
      if (b.kind === "code") return b.text;
      return flat(b.text);
    })
    .join("\n\n");
}

function openLink(href: string) {
  if (Capacitor.isNativePlatform()) void Browser.open({ url: href });
  else window.open(href, "_blank", "noopener");
}

function InlineText({ text }: { text: string }) {
  return (
    <>
      {parseInline(text).map((p, i) => {
        // biome-ignore-start lint/suspicious/noArrayIndexKey: pedaços estáticos da mesma linha
        if (p.kind === "bold") return <strong key={i}>{p.text}</strong>;
        if (p.kind === "italic") return <em key={i}>{p.text}</em>;
        if (p.kind === "code")
          return (
            <code key={i} className="rounded bg-surface px-1 font-mono text-[0.92em]">
              {p.text}
            </code>
          );
        if (p.kind === "link")
          return (
            <button
              key={i}
              type="button"
              className="text-accent underline underline-offset-2"
              onClick={() => openLink(p.href)}
            >
              {p.text}
            </button>
          );
        return <span key={i}>{p.text}</span>;
        // biome-ignore-end lint/suspicious/noArrayIndexKey: pedaços estáticos
      })}
    </>
  );
}

/** Linhas com quebra; a chave é a posição da linha no texto. */
function withBreaks(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  let at = 0;
  for (const line of text.split("\n")) {
    if (at > 0) out.push(<br key={`b${at}`} />);
    out.push(<InlineText key={`l${at}`} text={line} />);
    at += line.length + 1;
  }
  return out;
}

export function Markdown({ text }: { text: string }) {
  return (
    <div className="grid gap-2 leading-relaxed">
      {parseMarkdown(text).map((b, i) => {
        const key = `${b.kind}-${i}`;
        switch (b.kind) {
          case "heading":
            return (
              <p
                key={key}
                className={`font-semibold ${b.level === 1 ? "text-base" : "text-[0.95rem]"}`}
              >
                <InlineText text={b.text} />
              </p>
            );
          case "list": {
            const Tag = b.ordered ? "ol" : "ul";
            return (
              <Tag
                key={key}
                className={`grid gap-1 pl-5 ${b.ordered ? "list-decimal" : "list-disc"}`}
              >
                {b.items.map((item, j) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: itens na ordem da resposta
                  <li key={j}>
                    <InlineText text={item} />
                  </li>
                ))}
              </Tag>
            );
          }
          case "quote":
            return (
              <blockquote key={key} className="border-l-2 border-line pl-3 text-muted">
                {withBreaks(b.text)}
              </blockquote>
            );
          case "code":
            return (
              <pre
                key={key}
                className="overflow-x-auto rounded-lg bg-surface p-2 font-mono text-xs"
              >
                {b.text}
              </pre>
            );
          case "table":
            return (
              <div key={key} className="overflow-x-auto">
                <table className="w-full border-collapse text-xs">
                  <tbody>
                    {b.rows.map((row, r) => (
                      // biome-ignore lint/suspicious/noArrayIndexKey: linhas na ordem da tabela
                      <tr key={r} className={r === 0 ? "font-semibold" : ""}>
                        {row.map((cell, c) => (
                          // biome-ignore lint/suspicious/noArrayIndexKey: colunas na ordem
                          <td key={c} className="border border-line px-2 py-1">
                            <InlineText text={cell} />
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          default:
            return <p key={key}>{withBreaks(b.text)}</p>;
        }
      })}
    </div>
  );
}
