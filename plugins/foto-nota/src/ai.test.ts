import { describe, expect, it } from "vitest";
import { cleanTranscription, splitTitle, transcribePrompt } from "./ai";

describe("Ler com IA", () => {
  it("limpa crases e a frase de introdução", () => {
    expect(cleanTranscription("```markdown\n## Citologia\n\nA célula.\n```")).toBe(
      "## Citologia\n\nA célula.",
    );
    expect(cleanTranscription("Aqui está a transcrição da foto:\n\nTexto\n\n\n\nMais")).toBe(
      "Texto\n\nMais",
    );
  });

  it("usa o primeiro título como título da nota", () => {
    expect(splitTitle("## Citologia\n\nA célula é…")).toEqual({
      title: "Citologia",
      rest: "A célula é…",
    });
    expect(splitTitle("Sem título aqui")).toEqual({ title: "", rest: "Sem título aqui" });
  });

  it("diz a ordem quando há várias fotos", () => {
    expect(transcribePrompt(1, 3)).toContain("2 de 3");
    expect(transcribePrompt(0, 1)).toBe("Transcreva esta foto.");
  });
});
