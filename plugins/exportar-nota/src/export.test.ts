import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import type { NoteDocNode } from "@estudarella/plugin-sdk";
import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { fileNameFor, toBlocks } from "./blocks";
import { buildDocx } from "./docx";
import { FONT_FILES, type PdfFonts } from "./fonts";
import { buildPdf } from "./pdf";

const t = (text: string, marks: string[] = []): NoteDocNode => ({
  type: "text",
  text,
  ...(marks.length ? { marks: marks.map((type) => ({ type })) } : {}),
});
const p = (...content: NoteDocNode[]): NoteDocNode => ({ type: "paragraph", content });
const li = (...content: NoteDocNode[]): NoteDocNode => ({ type: "listItem", content });

const doc: NoteDocNode = {
  type: "doc",
  content: [
    { type: "heading", attrs: { level: 2 }, content: [t("Mitose & meiose")] },
    p(
      t("A célula "),
      t("divide", ["bold"]),
      t(" em "),
      t("fases", ["italic"]),
      { type: "hardBreak" },
      t("Δ = π → ∞"),
    ),
    p(
      t("Veja "),
      { type: "noteLink", attrs: { id: "n2", label: "Citologia", text: null } },
      t(" e "),
      {
        type: "text",
        text: "o site",
        marks: [{ type: "link", attrs: { href: "https://exemplo.org" } }],
      },
    ),
    {
      type: "bulletList",
      content: [
        li(p(t("prófase")), { type: "orderedList", content: [li(p(t("a"))), li(p(t("b")))] }),
        li(p(t("metáfase"))),
      ],
    },
    { type: "orderedList", attrs: { start: 3 }, content: [li(p(t("três"))), li(p(t("quatro")))] },
    { type: "blockquote", content: [p(t("citação"))] },
    { type: "codeBlock", content: [t("x = 1\ny = 2")] },
    { type: "horizontalRule" },
    { type: "pluginEmbed", attrs: { pluginId: "esqueleto-3d", label: "Fêmur", data: {} } },
    p(),
  ],
};

describe("nota → blocos", () => {
  it("mantém a estrutura e a formatação", () => {
    const blocks = toBlocks(doc);
    expect(blocks.map((b) => b.kind)).toEqual([
      "heading",
      "paragraph",
      "paragraph",
      "item",
      "item",
      "item",
      "item",
      "item",
      "item",
      "paragraph",
      "code",
      "rule",
      "embed",
    ]);
    expect(blocks[1]).toMatchObject({
      runs: [
        { text: "A célula " },
        { text: "divide", bold: true },
        { text: " em " },
        { text: "fases", italic: true },
        { text: "\nΔ = π → ∞" },
      ],
    });
    expect(blocks[2]).toMatchObject({
      runs: [
        { text: "Veja " },
        { text: "Citologia", italic: true },
        { text: " e " },
        { text: "o site", link: "https://exemplo.org" },
      ],
    });
    expect(blocks.slice(3, 9).map((b) => (b.kind === "item" ? [b.depth, b.number] : null))).toEqual(
      [
        [0, null],
        [1, 1],
        [1, 2],
        [0, null],
        [0, 3],
        [0, 4],
      ],
    );
    expect(blocks[9]).toMatchObject({ kind: "paragraph", quote: true });
  });

  it("não aceita links perigosos", () => {
    const blocks = toBlocks({
      type: "doc",
      content: [
        p({
          type: "text",
          text: "x",
          marks: [{ type: "link", attrs: { href: "javascript:alert(1)" } }],
        }),
      ],
    });
    expect(blocks[0]).toMatchObject({ runs: [{ text: "x" }] });
    expect((blocks[0] as { runs: { link?: string }[] }).runs[0]?.link).toBeUndefined();
  });

  it("nome do arquivo", () => {
    expect(fileNameFor("Bio: célula/núcleo?", "pdf")).toBe("Bio célula núcleo.pdf");
    expect(fileNameFor("  ", "docx")).toBe("Nota.docx");
  });
});

describe("DOCX", () => {
  it("gera um pacote do Word válido", () => {
    const files = unzipSync(
      new Uint8Array(buildDocx("Mitose", toBlocks(doc), { includeTitle: true })),
    );
    expect(Object.keys(files).sort()).toEqual([
      "[Content_Types].xml",
      "_rels/.rels",
      "docProps/core.xml",
      "word/_rels/document.xml.rels",
      "word/document.xml",
      "word/numbering.xml",
      "word/styles.xml",
    ]);
    const xml = strFromU8(files["word/document.xml"] as Uint8Array);
    expect(xml).toContain('<w:pStyle w:val="Title"/>');
    expect(xml).toContain("Mitose &amp; meiose");
    expect(xml).toContain('<w:pStyle w:val="Heading2"/>');
    expect(xml).toContain('<w:b/></w:rPr><w:t xml:space="preserve">divide');
    expect(xml).toContain("<w:br/>");
    expect(xml).toContain('<w:hyperlink r:id="rIdLink1">');
    expect(strFromU8(files["word/_rels/document.xml.rels"] as Uint8Array)).toContain(
      'Target="https://exemplo.org"',
    );
    // Cada lista numerada recomeça do próprio número.
    const numbering = strFromU8(files["word/numbering.xml"] as Uint8Array);
    expect(numbering).toContain('<w:startOverride w:val="3"/>');
    expect(numbering).toContain('<w:startOverride w:val="1"/>');
    // XML bem formado (sem caracteres de controle nem tags soltas).
    for (const name of Object.keys(files).filter(
      (n) => n.endsWith(".xml") || n.endsWith(".rels"),
    )) {
      const content = strFromU8(files[name] as Uint8Array);
      // biome-ignore lint/suspicious/noControlCharactersInRegex: tira/procura caracteres de controle
      expect(content).not.toMatch(/[\u0000-\u0008]/);
      expect(content.match(/<w:p>/g)?.length ?? 0).toBe(content.match(/<\/w:p>/g)?.length ?? 0);
    }
  });

  it("sem título no topo quando o usuário desmarca", () => {
    const files = unzipSync(
      new Uint8Array(buildDocx("Mitose", toBlocks(doc), { includeTitle: false })),
    );
    expect(strFromU8(files["word/document.xml"] as Uint8Array)).not.toContain('w:val="Title"');
  });
});

describe("PDF", () => {
  const dir = join(
    dirname(createRequire(import.meta.url).resolve("dejavu-fonts-ttf/package.json")),
    "ttf",
  );
  const fonts = Object.fromEntries(
    Object.entries(FONT_FILES).map(([key, file]) => [
      key,
      readFileSync(join(dir, file)).toString("binary"),
    ]),
  ) as unknown as PdfFonts;
  const pages = (pdf: ArrayBuffer) =>
    (
      Buffer.from(pdf)
        .toString("latin1")
        .match(/\/Type \/Page\b/g) ?? []
    ).length;

  it("gera um PDF com a fonte embutida", () => {
    const pdf = buildPdf("Mitose", toBlocks(doc), { includeTitle: true }, fonts);
    const head = Buffer.from(pdf).toString("latin1");
    expect(head.startsWith("%PDF-")).toBe(true);
    expect(head).toContain("DejaVu");
    expect(head).toContain("/URI (https://exemplo.org)");
    expect(pages(pdf)).toBe(1);
  });

  it("quebra em várias páginas e palavras enormes", () => {
    const long: NoteDocNode = {
      type: "doc",
      content: Array.from({ length: 120 }, (_, i) =>
        p(t(`Parágrafo ${i} `.repeat(20)), t("x".repeat(400))),
      ),
    };
    const pdf = buildPdf("Longa", toBlocks(long), { includeTitle: false }, fonts);
    expect(pages(pdf)).toBeGreaterThan(5);
  });

  it("nota vazia", () => {
    const pdf = buildPdf(
      "",
      toBlocks({ type: "doc", content: [p()] }),
      { includeTitle: true },
      fonts,
    );
    expect(pages(pdf)).toBe(1);
  });
});

it("o build copia as mesmas fontes que o PDF usa", () => {
  const config = readFileSync(new URL("../vite.config.ts", import.meta.url), "utf8");
  for (const file of Object.values(FONT_FILES)) expect(config).toContain(`"${file}"`);
});
