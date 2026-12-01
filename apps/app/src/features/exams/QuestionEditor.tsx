import { MAX_OPTIONS, MIN_OPTIONS, type QuestionDraft, validateQuestion } from "@estudarella/core";
import { newId, type QuestionInput } from "@estudarella/db";
import { Plus, X } from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import {
  Button,
  Dialog,
  DialogActions,
  Field,
  IconButton,
  Input,
  Textarea,
} from "../../components/ui";
import { ImagePicker } from "../cards/CardEditor";

type Draft = QuestionDraft & { explanation: string };

const optionId = () => `o${newId().slice(-8)}`;

const empty = (): Draft => {
  const options = [
    { id: optionId(), text: "" },
    { id: optionId(), text: "" },
    { id: optionId(), text: "" },
    { id: optionId(), text: "" },
  ];
  return {
    type: "multiple",
    prompt: "",
    options,
    correctOptionId: null,
    expectedAnswer: "",
    explanation: "",
    points: 1,
    imageAssetId: null,
  };
};

const fromInput = (q: QuestionInput): Draft => ({
  type: q.type,
  prompt: q.prompt,
  options:
    q.type === "multiple" && q.options?.length ? q.options.map((o) => ({ ...o })) : empty().options,
  correctOptionId: q.correctOptionId ?? null,
  expectedAnswer: q.expectedAnswer ?? "",
  explanation: q.explanation ?? "",
  points: q.points ?? 1,
  imageAssetId: q.imageAssetId ?? null,
});

/** Criar ou editar uma questão (múltipla escolha ou dissertativa). */
export function QuestionEditor({
  open,
  onClose,
  question,
  onSave,
}: {
  open: boolean;
  onClose: () => void;
  /** Questão a editar; ausente = nova. */
  question?: QuestionInput;
  onSave: (input: QuestionInput) => void | Promise<void>;
}) {
  const [draft, setDraft] = useState<Draft>(empty);
  const [problems, setProblems] = useState<string[]>([]);

  useEffect(() => {
    if (!open) return;
    setDraft(question ? fromInput(question) : empty());
    setProblems([]);
  }, [open, question]);

  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const setOption = (id: string, text: string) =>
    set({ options: draft.options.map((o) => (o.id === id ? { ...o, text } : o)) });

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const found = validateQuestion(draft);
    setProblems(found);
    if (found.length) return;
    await onSave({
      type: draft.type,
      prompt: draft.prompt,
      imageAssetId: draft.imageAssetId ?? null,
      options: draft.type === "multiple" ? draft.options : [],
      correctOptionId: draft.type === "multiple" ? draft.correctOptionId : null,
      expectedAnswer: draft.type === "essay" ? draft.expectedAnswer : null,
      explanation: draft.explanation,
      points: draft.points,
    });
    onClose();
  };

  return (
    <Dialog open={open} onClose={onClose} title={question ? "Editar questão" : "Nova questão"}>
      <form className="grid gap-4" onSubmit={submit}>
        <div role="radiogroup" aria-label="Tipo de questão" className="grid grid-cols-2 gap-2">
          {(
            [
              ["multiple", "Múltipla escolha"],
              ["essay", "Dissertativa"],
            ] as const
          ).map(([type, label]) => (
            // biome-ignore lint/a11y/useSemanticElements: botões de alternância com papel de rádio
            <button
              key={type}
              type="button"
              role="radio"
              aria-checked={draft.type === type}
              onClick={() => set({ type })}
              className={`min-h-11 rounded-lg border text-sm font-medium ${
                draft.type === type
                  ? "border-accent bg-accent-soft text-accent"
                  : "border-line bg-surface text-muted"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <Field label="Enunciado">
          {(id) => (
            <Textarea
              id={id}
              rows={3}
              value={draft.prompt}
              onChange={(e) => set({ prompt: e.target.value })}
              maxLength={3000}
              autoFocus
            />
          )}
        </Field>
        <ImagePicker
          label="Imagem do enunciado"
          value={draft.imageAssetId ?? undefined}
          onChange={(imageAssetId) => set({ imageAssetId: imageAssetId ?? null })}
        />

        {draft.type === "multiple" ? (
          <fieldset className="grid gap-2">
            <legend className="mb-1.5 text-sm font-medium">
              Alternativas <span className="font-normal text-muted">(marque a correta)</span>
            </legend>
            {draft.options.map((o, i) => (
              <div key={o.id} className="flex items-center gap-2">
                <input
                  type="radio"
                  name="correta"
                  className="size-5 shrink-0 accent-[var(--accent)]"
                  aria-label={`Alternativa ${letter(i)} é a correta`}
                  checked={draft.correctOptionId === o.id}
                  onChange={() => set({ correctOptionId: o.id })}
                />
                <span className="w-4 text-sm text-muted">{letter(i)}</span>
                <Input
                  value={o.text}
                  aria-label={`Alternativa ${letter(i)}`}
                  onChange={(e) => setOption(o.id, e.target.value)}
                  maxLength={1000}
                />
                <IconButton
                  label={`Remover alternativa ${letter(i)}`}
                  disabled={draft.options.length <= MIN_OPTIONS}
                  onClick={() =>
                    set({
                      options: draft.options.filter((x) => x.id !== o.id),
                      correctOptionId:
                        draft.correctOptionId === o.id ? null : draft.correctOptionId,
                    })
                  }
                >
                  <X size={16} aria-hidden />
                </IconButton>
              </div>
            ))}
            {draft.options.length < MAX_OPTIONS && (
              <Button
                size="sm"
                variant="ghost"
                className="w-fit"
                onClick={() => set({ options: [...draft.options, { id: optionId(), text: "" }] })}
              >
                <Plus size={16} aria-hidden />
                Alternativa
              </Button>
            )}
          </fieldset>
        ) : (
          <Field label="Resposta esperada" hint="Os pontos que uma boa resposta deve ter.">
            {(id) => (
              <Textarea
                id={id}
                rows={3}
                value={draft.expectedAnswer ?? ""}
                onChange={(e) => set({ expectedAnswer: e.target.value })}
                maxLength={4000}
              />
            )}
          </Field>
        )}

        <Field label="Explicação (opcional)" hint="Aparece no resultado, depois de entregar.">
          {(id) => (
            <Textarea
              id={id}
              rows={2}
              value={draft.explanation}
              onChange={(e) => set({ explanation: e.target.value })}
              maxLength={2000}
            />
          )}
        </Field>
        <Field label="Peso">
          {(id) => (
            <Input
              id={id}
              type="number"
              inputMode="decimal"
              min={0.5}
              max={100}
              step={0.5}
              className="max-w-28"
              value={draft.points}
              onChange={(e) => set({ points: Number(e.target.value) })}
            />
          )}
        </Field>

        {problems.length > 0 && (
          <ul className="grid gap-1 text-sm text-danger" role="alert">
            {problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        )}
        <DialogActions>
          <Button onClick={onClose}>Cancelar</Button>
          <Button type="submit" variant="primary">
            Salvar questão
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

export const letter = (i: number) => String.fromCharCode(65 + i);
