import { describe, expect, it } from "vitest";
import { parseSse, visibleAnswer } from "./client";
import { noteTextOf, parseInline, parseMarkdown, plainOf } from "./markdown";

describe("markdown das respostas", () => {
  it("blocos: título, lista, numerada, tabela, código e parágrafo", () => {
    const blocks = parseMarkdown(
      "## Mitose\nDivide a célula.\n\n- prófase\n- metáfase\n\n1. um\n2. dois\n\n| Fase | O que acontece |\n|---|---|\n| Prófase | condensa |\n\n```\nx = 1\n```",
    );
    expect(blocks.map((b) => b.kind)).toEqual([
      "heading",
      "paragraph",
      "list",
      "list",
      "table",
      "code",
    ]);
    expect(blocks[2]).toEqual({ kind: "list", ordered: false, items: ["prófase", "metáfase"] });
    expect(blocks[4]).toEqual({
      kind: "table",
      rows: [
        ["Fase", "O que acontece"],
        ["Prófase", "condensa"],
      ],
    });
  });

  it("dentro da linha: negrito, itálico, código e link só https", () => {
    expect(
      parseInline("A **mitocôndria** faz *respiração* com `ATP` [ver](https://x.org) 2*3*4"),
    ).toEqual([
      { kind: "text", text: "A " },
      { kind: "bold", text: "mitocôndria" },
      { kind: "text", text: " faz " },
      { kind: "italic", text: "respiração" },
      { kind: "text", text: " com " },
      { kind: "code", text: "ATP" },
      { kind: "text", text: " " },
      { kind: "link", text: "ver", href: "https://x.org" },
      { kind: "text", text: " 2*3*4" },
    ]);
    // HTML vira texto, nunca elemento.
    expect(parseInline("<img src=x onerror=alert(1)>")).toEqual([
      { kind: "text", text: "<img src=x onerror=alert(1)>" },
    ]);
  });

  it("texto simples (voz, copiar) e texto de nota", () => {
    const md = "## Fases\n**Prófase**: condensa.\n\n- um\n- dois";
    expect(plainOf(md)).toBe("Fases\n\nPrófase: condensa.\n\n- um\n- dois");
    expect(noteTextOf(md)).toBe("## Fases\n\nPrófase: condensa.\n\n- um\n- dois");
  });
});

describe("resposta aos poucos", () => {
  it("lê o fluxo SSE, guardando a linha pela metade", () => {
    const a = parseSse('data: {"choices":[{"delta":{"content":"Ol"}}]}\n\ndata: {"choices":[{"de');
    expect(a.deltas).toEqual(["Ol"]);
    const b = parseSse(`${a.rest}lta":{"content":"á!"}}]}\n\ndata: [DONE]\n`);
    expect(b).toEqual({ deltas: ["á!"], rest: "", done: true, usage: null });
  });

  it("esconde o raciocínio, inclusive o que ainda não terminou", () => {
    expect(visibleAnswer("<think>hmm</think>Olá")).toBe("Olá");
    expect(visibleAnswer("<think>ainda pensan")).toBe("");
  });
});
