import { describe, expect, it } from "vitest";
import {
  applyEdits,
  cardsFromAi,
  type ExamRequest,
  examFromAi,
  examMessages,
  gradeFromAi,
  mascotSystem,
  noteReminder,
  parseEdits,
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

describe("economia de tokens", () => {
  it("prova em partes: o começo do pedido é igual em todas (cache do provedor)", () => {
    const req: ExamRequest = {
      sources: [{ title: "Citologia", text: "A mitocôndria faz a respiração." }],
      theme: "organelas",
      count: 25,
      mode: "mixed",
      difficulty: "media",
      optionCount: 4,
    };
    const first = examMessages(req, "MATERIAL", 10, []);
    const second = examMessages(req, "MATERIAL", 5, ["Q1", "Q2"]);
    expect(first[0]).toEqual(second[0]);
    const a = String(first[1]?.content);
    const b = String(second[1]?.content);
    const prefix = "Material:\nMATERIAL\n\nFoco: organelas\n\nPedido: crie ";
    expect(a.startsWith(prefix)).toBe(true);
    expect(b.startsWith(prefix)).toBe(true);
    expect(a).toContain("crie 10 questões.");
    expect(b).toMatch(/crie 5 questões\.\n\nJá existem[\s\S]*- Q2$/);
    // Sem material, o texto livre é o tema.
    expect(String(examMessages({ ...req, sources: [] }, "", 1, [])[1]?.content)).toBe(
      "Tema: organelas\n\nPedido: crie 1 questão.",
    );
  });

  it("histórico: nota entregue vira lembrete curto, e o mascote sabe que não deve escrevê-lo", () => {
    expect(noteReminder({ title: "Mitose" })).toMatch(
      /^\[Registro do app: .*uma nota nova, "Mitose"/,
    );
    expect(noteReminder({ title: "Aula", noteId: "n1" })).toContain(
      "versão alterada da nota aberta",
    );
    expect(mascotSystem("Ella", {})).toContain("[Registro do app:");
  });
});

describe("alterações pontuais na nota aberta", () => {
  const note =
    "## Célula\n\n- A mitocôndria faz a fotossíntese.\n- O núcleo guarda o DNA.\n\nFim ⟦1⟧";

  it("aplica trocas, inclusive com espaços diferentes; acrescenta e apaga", () => {
    const { text, edits } = parseEdits(`Corrigi e acrescentei.
<alteracoes titulo="Célula">
<trocar>
- A mitocôndria faz a fotossíntese.
</trocar>
<por>
- A mitocôndria faz a respiração celular.
</por>
<trocar>-   O núcleo   guarda o DNA.</trocar>
<por>- O núcleo guarda o DNA.
- O ribossomo fabrica proteínas.</por>
<trocar>Fim ⟦1⟧</trocar><por></por>
</alteracoes>`);
    expect(text).toBe("Corrigi e acrescentei.");
    expect(edits?.title).toBe("Célula");
    expect(applyEdits(note, edits?.pairs ?? [])).toBe(
      "## Célula\n\n- A mitocôndria faz a respiração celular.\n- O núcleo guarda o DNA.\n- O ribossomo fabrica proteínas.",
    );
  });

  it("trecho que não existe ou que aparece duas vezes: não aplica nada", () => {
    expect(applyEdits(note, [{ from: "- Não existe.", to: "x" }])).toBeNull();
    expect(applyEdits("a\nb\na", [{ from: "a", to: "c" }])).toBeNull();
    expect(applyEdits(note, [])).toBeNull();
  });

  it("na conversa, o bloco de alterações não aparece, nem pela metade", () => {
    expect(
      splitNote('Pronto. <alteracoes titulo="X"><trocar>a</trocar><por>b</por></alteracoes>'),
    ).toEqual({
      text: "Pronto.",
      note: null,
    });
    expect(splitNote("Vou corrigir <alteracoes><trocar>a").text).toBe("Vou corrigir");
    expect(splitNote("Vou corrigir <alter").text).toBe("Vou corrigir");
  });
});
