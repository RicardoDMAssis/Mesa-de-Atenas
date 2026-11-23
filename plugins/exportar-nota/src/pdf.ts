import { jsPDF } from "jspdf";
import type { Block, Run } from "./blocks";
import { FONT_FILES, type PdfFonts } from "./fonts";

/*
 * PDF com o jsPDF. A fonte DejaVu vai junto com o plugin (acentos, letras gregas, setas e
 * símbolos de matemática saem certos, sem internet). A diagramação é feita aqui: trechos com
 * formatações diferentes na mesma linha, quebra de linha por palavra e de página por linha.
 */

const PT = 0.3528; // mm por ponto
const PAGE = { width: 210, height: 297, margin: 20 };
const WIDTH = PAGE.width - 2 * PAGE.margin;
const BOTTOM = PAGE.height - PAGE.margin;
const LINE = 1.45;
const SIZE = { body: 11, title: 22, code: 9.5, small: 8.5, h: { 1: 19, 2: 15.5, 3: 13 } };
const COLOR = {
  text: "#1f1d1a",
  muted: "#6d675f",
  link: "#1f5fbf",
  rule: "#bbbbbb",
  code: "#f2f2f2",
};
const INDENT = 6; // recuo por nível de lista (mm)

interface Style {
  size: number;
  bold?: boolean;
  italic?: boolean;
  color?: string;
}

interface Piece {
  text: string;
  run: Run;
  width: number;
}

export function buildPdf(
  title: string,
  blocks: Block[],
  options: { includeTitle: boolean },
  fonts: PdfFonts,
): ArrayBuffer {
  const doc = new jsPDF({ unit: "mm", format: "a4", compress: true });
  for (const [key, file] of Object.entries(FONT_FILES) as [keyof PdfFonts, string][]) {
    doc.addFileToVFS(file, fonts[key]);
    if (key === "mono") doc.addFont(file, "DejaVuMono", "normal");
    else {
      const style = { regular: "normal", bold: "bold", italic: "italic", boldItalic: "bolditalic" }[
        key
      ];
      doc.addFont(file, "DejaVu", style);
    }
  }
  doc.setProperties({ title: title || "Nota", creator: "Estudarella" });
  doc.setLanguage("pt-BR");
  doc.setLineHeightFactor(LINE);

  let y = PAGE.margin;

  const font = (run: Run, style: Style) => {
    if (run.code) doc.setFont("DejaVuMono", "normal");
    else {
      const bold = run.bold || style.bold;
      const italic = run.italic || style.italic;
      doc.setFont(
        "DejaVu",
        bold && italic ? "bolditalic" : bold ? "bold" : italic ? "italic" : "normal",
      );
    }
    doc.setFontSize(run.code ? style.size * 0.92 : style.size);
  };

  const ensure = (height: number) => {
    if (y + height > BOTTOM) {
      doc.addPage();
      y = PAGE.margin;
    }
  };

  /**
   * Escreve trechos formatados a partir de `x`, quebrando dentro de `maxWidth`. `onLine` é
   * chamado antes de cada linha ser desenhada (já na página certa): fundo, barra, marcador.
   */
  const flow = (
    runs: Run[],
    style: Style,
    x: number,
    maxWidth: number,
    onLine?: (top: number, height: number, first: boolean) => void,
  ) => {
    const lineHeight = style.size * PT * LINE;
    let line: Piece[] = [];
    let lineWidth = 0;
    let first = true;

    const flush = () => {
      // Espaços no fim da linha não contam.
      while (line.length && !line.at(-1)?.text.trim()) line.pop();
      ensure(lineHeight);
      onLine?.(y, lineHeight, first);
      first = false;
      let cx = x;
      const baseline = y + style.size * PT * 1.05;
      for (const piece of line) {
        font(piece.run, style);
        const color = piece.run.link ? COLOR.link : (style.color ?? COLOR.text);
        doc.setTextColor(color);
        if (piece.run.code) {
          doc.setFillColor(COLOR.code);
          doc.rect(cx, y + lineHeight * 0.12, piece.width, lineHeight * 0.8, "F");
        }
        doc.text(piece.text, cx, baseline);
        if (piece.run.underline || piece.run.link || piece.run.strike) {
          doc.setDrawColor(color);
          doc.setLineWidth(0.2);
          const ly = piece.run.strike ? baseline - style.size * PT * 0.3 : baseline + 0.6;
          doc.line(cx, ly, cx + piece.width, ly);
        }
        if (piece.run.link) doc.link(cx, y, piece.width, lineHeight, { url: piece.run.link });
        cx += piece.width;
      }
      y += lineHeight;
      line = [];
      lineWidth = 0;
    };

    const push = (token: string, run: Run) => {
      font(run, style);
      const space = !token.trim();
      if (space && line.length === 0) return; // sem espaço no começo da linha
      let width = doc.getTextWidth(token);
      if (lineWidth + width > maxWidth && line.length) {
        flush();
        if (space) return;
        font(run, style);
      }
      // Palavra maior que a linha inteira (ex.: um endereço longo): quebra por letra.
      if (width > maxWidth) {
        let chunk = "";
        for (const ch of Array.from(token)) {
          if (chunk && doc.getTextWidth(chunk + ch) > maxWidth) {
            line.push({ text: chunk, run, width: doc.getTextWidth(chunk) });
            flush();
            font(run, style);
            chunk = ch;
          } else chunk += ch;
        }
        token = chunk;
        width = doc.getTextWidth(chunk);
      }
      line.push({ text: token, run, width });
      lineWidth += width;
    };

    const blankLine = () => {
      ensure(lineHeight);
      onLine?.(y, lineHeight, first);
      first = false;
      y += lineHeight;
    };

    for (const run of runs) {
      run.text.split("\n").forEach((part, i) => {
        if (i > 0) {
          if (line.length) flush();
          else blankLine();
        }
        for (const token of part.match(/\s+|\S+/g) ?? []) push(token, run);
      });
    }
    if (line.length) flush();
    else if (first) blankLine(); // parágrafo vazio: uma linha em branco
  };

  const gap = (mm: number) => {
    y += mm;
  };
  const hasTitle = options.includeTitle && Boolean(title.trim());

  if (hasTitle) {
    flow([{ text: title.trim() }], { size: SIZE.title, bold: true }, PAGE.margin, WIDTH);
    gap(4);
  }

  /** Barra cinza à esquerda das citações, linha por linha (acompanha a troca de página). */
  const quoteBar = (top: number, height: number) => {
    doc.setDrawColor(COLOR.rule);
    doc.setLineWidth(1);
    doc.line(PAGE.margin + 1.5, top, PAGE.margin + 1.5, top + height);
  };

  blocks.forEach((block, index) => {
    const next = blocks[index + 1];
    switch (block.kind) {
      case "heading": {
        const size = SIZE.h[block.level];
        if (index > 0 || hasTitle) gap(size * PT * 0.8);
        // Título não fica sozinho no pé da página.
        ensure(size * PT * LINE + SIZE.body * PT * LINE * 2);
        flow(block.runs, { size, bold: true }, PAGE.margin, WIDTH);
        gap(1.2);
        break;
      }
      case "paragraph": {
        const x = PAGE.margin + (block.quote ? 6 : 0);
        flow(
          block.runs,
          { size: SIZE.body, italic: block.quote, color: block.quote ? COLOR.muted : undefined },
          x,
          PAGE.margin + WIDTH - x,
          block.quote ? quoteBar : undefined,
        );
        const nextQuote = Boolean(next && "quote" in next && next.quote);
        const tight = next?.kind === "item" || (block.quote && nextQuote);
        if (block.quote && tight) {
          quoteBar(y, 1);
          gap(1);
        } else gap(tight ? 1 : 2.5);
        break;
      }
      case "item": {
        const indent = PAGE.margin + (block.quote ? 6 : 0) + INDENT * (block.depth + 1);
        const marker =
          block.number !== null ? `${block.number}.` : (["•", "◦", "▪"][block.depth % 3] as string);
        flow(
          block.runs,
          { size: SIZE.body },
          indent,
          PAGE.margin + WIDTH - indent,
          (top, height, firstLine) => {
            if (block.quote) quoteBar(top, height);
            if (!firstLine) return;
            doc.setFont("DejaVu", "normal");
            doc.setFontSize(SIZE.body);
            doc.setTextColor(COLOR.text);
            doc.text(marker, indent - 1.5, top + SIZE.body * PT * 1.05, { align: "right" });
          },
        );
        gap(next?.kind === "item" ? 0.6 : 2.5);
        break;
      }
      case "code":
        gap(0.5);
        for (const text of block.text.split("\n")) {
          flow(
            [{ text: text || " ", code: true }],
            { size: SIZE.code / 0.92 },
            PAGE.margin + 2,
            WIDTH - 4,
            (top, height) => {
              doc.setFillColor(COLOR.code);
              doc.rect(PAGE.margin, top, WIDTH, height, "F");
            },
          );
        }
        gap(3);
        break;
      case "rule":
        ensure(6);
        gap(3);
        doc.setDrawColor(COLOR.rule);
        doc.setLineWidth(0.3);
        doc.line(PAGE.margin, y, PAGE.margin + WIDTH, y);
        gap(3);
        break;
      case "embed":
        flow(
          [{ text: `[${block.label}]`, italic: true }],
          { size: SIZE.body, color: COLOR.muted },
          PAGE.margin,
          WIDTH,
        );
        gap(2.5);
        break;
    }
  });

  // Número da página no rodapé.
  const pages = doc.getNumberOfPages();
  if (pages > 1) {
    for (let i = 1; i <= pages; i++) {
      doc.setPage(i);
      doc.setFont("DejaVu", "normal");
      doc.setFontSize(SIZE.small);
      doc.setTextColor(COLOR.muted);
      doc.text(`${i} / ${pages}`, PAGE.width / 2, PAGE.height - PAGE.margin / 2, {
        align: "center",
      });
    }
  }

  return doc.output("arraybuffer");
}
