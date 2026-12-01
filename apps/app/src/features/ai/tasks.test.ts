import { describe, expect, it } from "vitest";
import {
  cardsFromAi,
  examFromAi,
  gradeFromAi,
  mascotSystem,
  salvageObjects,
  splitNote,
} from "./tasks";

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

describe("provas geradas pela IA", () => {
  it("aceita múltipla escolha e dissertativa, descarta o inválido", () => {
    const text = `\`\`\`json
[{"tipo":"multipla","enunciado":"Capital da França?","alternativas":["Paris","Roma","Lisboa","Madri"],"correta":0,"explicacao":"Paris é a capital."},
 {"tipo":"multipla","enunciado":"Letra","alternativas":["A1","B1"],"correta":"B"},
 {"tipo":"multipla","enunciado":"Texto","alternativas":["sim","não"],"correta":"não"},
 {"tipo":"multipla","enunciado":"Sem certa","alternativas":["x","y"],"correta":7},
 {"tipo":"multipla","enunciado":"Repetida","alternativas":["x","X"],"correta":0},
 {"tipo":"dissertativa","enunciado":"Explique a fotossíntese.","resposta":"Luz vira energia química."},
 {"tipo":"dissertativa","enunciado":"Sem resposta"}]
\`\`\``;
    const qs = examFromAi(text, "nota-1");
    expect(qs.map((q) => q.prompt)).toEqual([
      "Capital da França?",
      "Letra",
      "Texto",
      "Explique a fotossíntese.",
    ]);
    expect(qs[0]).toMatchObject({
      type: "multiple",
      correctOptionId: "o1",
      explanation: "Paris é a capital.",
      sourceNoteId: "nota-1",
    });
    expect(qs[1]?.correctOptionId).toBe("o2");
    expect(qs[2]?.correctOptionId).toBe("o2");
    expect(qs[3]).toMatchObject({ type: "essay", expectedAnswer: "Luz vira energia química." });
    expect(examFromAi("não consegui")).toEqual([]);
  });

  it("aproveita as questões completas de uma resposta cortada", () => {
    const cut =
      '[{"tipo":"dissertativa","enunciado":"A {chave}?","resposta":"B \\" ok"},{"tipo":"dissertativa","enunciado":"C?","resp';
    expect(salvageObjects(cut)).toEqual([
      { tipo: "dissertativa", enunciado: "A {chave}?", resposta: 'B " ok' },
    ]);
    expect(examFromAi(cut).map((q) => q.prompt)).toEqual(["A {chave}?"]);
  });

  it("lê a correção da dissertativa", () => {
    expect(gradeFromAi('{"nota":0.5,"comentario":"Quase.","faltou":"O CO2."}')).toEqual({
      fraction: 0.5,
      comment: "Quase.",
      missing: "O CO2.",
    });
    expect(gradeFromAi('{"nota":"8,5","comentario":"Boa"}')?.fraction).toBe(0.85);
    expect(gradeFromAi('{"nota":-2}')?.fraction).toBe(0);
    expect(gradeFromAi("sem nota")).toBeNull();
  });
});
