import { describe, expect, it } from "vitest";
import { cardsFromAi, mascotSystem, splitNote } from "./tasks";

describe("cards gerados pela IA", () => {
  it("aceita frente/verso e lacunas, descarta o malformado", () => {
    const text = `Aqui estão:
\`\`\`json
[{"frente":"O que faz a mitocôndria?","verso":"Respiração celular."},
 {"lacuna":"O {{c1::ribossomo}} fabrica proteínas."},
 {"lacuna":"sem lacuna nenhuma"},
 {"frente":"Só frente"},
 {"front":"Q","back":"A"}]
\`\`\``;
    expect(cardsFromAi(text)).toEqual([
      { front: "O que faz a mitocôndria?", back: "Respiração celular." },
      { cloze: "O {{c1::ribossomo}} fabrica proteínas." },
      { front: "Q", back: "A" },
    ]);
    expect(cardsFromAi('{"cards":[{"frente":"A","verso":"B"}]}')).toEqual([
      { front: "A", back: "B" },
    ]);
    expect(cardsFromAi("não sei")).toEqual([]);
  });
});

describe("mascote", () => {
  it("separa a nota pedida do resto da resposta", () => {
    const r = splitNote(
      'Claro! Aqui vai.\n<nota titulo="Mitose">## Fases\n- prófase\n- metáfase</nota>\nBons estudos!',
    );
    expect(r.note).toEqual({ title: "Mitose", text: "## Fases\n- prófase\n- metáfase" });
    expect(r.text).toBe("Claro! Aqui vai.\n\nBons estudos!");
    expect(splitNote("Só uma resposta.")).toEqual({ text: "Só uma resposta.", note: null });
  });

  it("reconhece a edição da nota aberta", () => {
    const r = splitNote(
      'Pronto, organizei.\n<nota alvo="atual" titulo="Mitose">## Fases\n⟦1⟧</nota>',
    );
    expect(r).toEqual({
      text: "Pronto, organizei.",
      note: { title: "Mitose", text: "## Fases\n⟦1⟧", edit: true },
    });
    expect(splitNote("Vou mudar <nota alvo").text).toBe("Vou mudar");
  });

  it("só manda a nota aberta quando o estudante incluiu", () => {
    expect(mascotSystem("Sapinho", {})).not.toContain("nota aberta");
    expect(mascotSystem("Sapinho", { note: { title: "Citologia", text: "A célula…" } })).toContain(
      "A célula…",
    );
  });
});
