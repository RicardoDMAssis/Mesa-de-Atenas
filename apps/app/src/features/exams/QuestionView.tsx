import type { ExamQuestion } from "@estudarella/db";
import { Markdown } from "../ai/markdown";
import { AssetImage } from "../cards/CardView";

/** Enunciado da questão: imagem (se houver) e texto com markdown simples. */
export function QuestionPrompt({
  question,
}: {
  question: Pick<ExamQuestion, "prompt" | "imageAssetId">;
}) {
  return (
    <div className="grid gap-3" data-testid="question-prompt">
      {question.imageAssetId && (
        <AssetImage hash={question.imageAssetId} alt="Imagem do enunciado" />
      )}
      {question.prompt && (
        <div className="text-base leading-relaxed">
          <Markdown text={question.prompt} />
        </div>
      )}
    </div>
  );
}

export const typeLabel = (type: ExamQuestion["type"]) =>
  type === "multiple" ? "Múltipla escolha" : "Dissertativa";

export const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
