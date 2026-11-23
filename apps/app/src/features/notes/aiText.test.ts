import { describe, expect, it } from "vitest";
import { aiTextToDoc, docToAiText, type PmNode, stripMarkers } from "./aiText";

const embed: PmNode = { type: "pluginEmbed", attrs: { pluginId: "p", data: 1, label: "x" } };
const link: PmNode = { type: "noteLink", attrs: { id: "n1", label: "Mitose", text: null } };
const doc: PmNode = {
  type: "doc",
  content: [
    { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Fases" }] },
    {
      type: "paragraph",
      content: [
        { type: "text", text: "Ver " },
        link,
        { type: "text", text: " e " },
        { type: "text", text: "isto", marks: [{ type: "bold" }] },
      ],
    },
    embed,
    {
      type: "bulletList",
      content: [
        {
          type: "listItem",
          content: [{ type: "paragraph", content: [{ type: "text", text: "a" }] }],
        },
        {
          type: "listItem",
          content: [{ type: "paragraph", content: [{ type: "text", text: "b" }] }],
        },
      ],
    },
  ],
};

describe("nota ⇄ texto da IA", () => {
  it("vira texto com marcadores e volta igual", () => {
    const { text, items } = docToAiText(doc);
    expect(text).toBe("## Fases\n\nVer ⟦1⟧ e **isto**\n\n⟦2⟧\n\n- a\n- b");
    const back = aiTextToDoc(text, items);
    expect(back.removed).toBe(0);
    expect(back.doc).toEqual(doc);
  });

  it("conta os itens que a IA tirou", () => {
    const { items } = docToAiText(doc);
    const back = aiTextToDoc("## Fases\n\nVer ⟦1⟧.\n\n1. um\n2. dois", items);
    expect(back.removed).toBe(1);
    expect(back.doc.content?.at(-1)?.type).toBe("orderedList");
  });

  it("ignora marcadores inventados e os tira ao criar nota nova", () => {
    expect(aiTextToDoc("oi ⟦9⟧", []).doc.content?.[0]).toEqual({
      type: "paragraph",
      content: [{ type: "text", text: "oi " }],
    });
    expect(stripMarkers("a ⟦1⟧\n⟦2⟧ b")).toBe("a\n b");
  });

  it("citação e itálico", () => {
    const back = aiTextToDoc("> uma *ideia*", []);
    expect(back.doc.content?.[0]).toEqual({
      type: "blockquote",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "uma " },
            { type: "text", text: "ideia", marks: [{ type: "italic" }] },
          ],
        },
      ],
    });
  });
});
