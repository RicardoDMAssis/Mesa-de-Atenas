import {
  type CardSource,
  type GeneratedQuestion,
  type QuestionMode,
  questionsFromCards,
  shuffle,
} from "@estudarella/core";
import {
  addQuestions,
  type BasicContent,
  type Card,
  type CardFallback,
  type ClozeContent,
  createExam,
  type Db,
  type Exam,
  type ExamQuestion,
  getDeck,
  getNote,
  listCards,
  listDecks,
  listNotes,
  type QuestionInput,
  visibleText,
} from "@estudarella/db";
import { Layers, Pencil, Sparkles } from "lucide-react";
import { type FormEvent, type ReactNode, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router";
import { SubjectSelect } from "../../components/SubjectSelect";
import { useToast } from "../../components/Toast";
import { Button, Dialog, DialogActions, Field, Input, Select, Textarea } from "../../components/ui";
import { useDatabase } from "../../data/DatabaseProvider";
import { useStudyDay, useSubjects } from "../../data/hooks";
import { useLiveQuery } from "../../data/useLiveQuery";
import { AiError } from "../ai/client";
import { ensureAiConsent } from "../ai/consent";
import { aiReady, useAiSettings } from "../ai/settings";
import {
  EXAM_MAX_QUESTIONS,
  type ExamDifficulty,
  type ExamRequest,
  generateExam,
} from "../ai/tasks";
import { QuestionEditor } from "./QuestionEditor";
import { plural, typeLabel } from "./QuestionView";

export type NewExamMode = "ai" | "deck" | "blank";

export interface NewExamStart {
  mode: NewExamMode;
  deckId?: string;
  noteId?: string;
}

type AiSource = "notes" | "deck" | "subject" | "theme";

interface Common {
  title: string;
  subjectId: string | null;
  timeLimit: string;
}

type Step =
  | { kind: "choose" }
  | { kind: "form"; mode: NewExamMode }
  | { kind: "generating"; done: number; total: number; controller: AbortController }
  | { kind: "review"; questions: (GeneratedQuestion & { checked: boolean; key: string })[] };

const MODES: Record<QuestionMode, string> = {
  mixed: "Misto",
  multiple: "Só múltipla escolha",
  essay: "Só dissertativas",
};

/** Card como fonte de questão (cards de plugin usam a reserva estática). */
export function cardSource(card: Card): CardSource | null {
  if (card.type === "cloze") {
    const c = card.content as ClozeContent;
    return { cardId: card.id, noteId: card.noteId, cloze: c.text, index: c.index, extra: c.extra };
  }
  if (card.type === "plugin") {
    const f = card.fallback as CardFallback | null;
    if (!f) return null;
    return {
      cardId: card.id,
      noteId: card.noteId,
      front: f.front,
      back: f.back,
      image: f.imageAssetId,
    };
  }
  const c = card.content as BasicContent;
  return {
    cardId: card.id,
    noteId: card.noteId,
    front: c.front,
    back: c.back,
    image: c.frontImage,
  };
}

/** Lacunas de um mesmo texto viram um card por lacuna; para a IA, basta o texto uma vez. */
function cardsAsText(cards: Card[]): string {
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const card of cards) {
    const { front, back } = visibleText(card);
    const text =
      card.type === "cloze"
        ? front.replace(/\{\{c\d+::(.*?)(?:::.*?)?\}\}/g, "$1")
        : `${front} — ${back}`;
    if (!text.trim() || seen.has(text)) continue;
    seen.add(text);
    lines.push(`- ${text}`);
  }
  return lines.join("\n");
}

const toInput = (q: GeneratedQuestion): QuestionInput => ({
  type: q.type,
  prompt: q.prompt,
  imageAssetId: q.imageAssetId ?? null,
  options: q.options,
  correctOptionId: q.correctOptionId,
  expectedAnswer: q.expectedAnswer,
  explanation: q.explanation,
  points: q.points,
  sourceCardId: q.sourceCardId,
  sourceNoteId: q.sourceNoteId,
});

/** Notas de uma matéria e das matérias abaixo dela. */
async function subjectSources(db: Db, subjectId: string, childrenOf: Map<string, string[]>) {
  const ids = new Set<string>();
  const visit = (id: string) => {
    ids.add(id);
    for (const child of childrenOf.get(id) ?? []) visit(child);
  };
  visit(subjectId);
  const notes = (await listNotes(db)).filter((n) => n.subjectId && ids.has(n.subjectId));
  const full = await Promise.all(notes.slice(0, 20).map((n) => getNote(db, n.id)));
  return full
    .filter((n) => n?.plainText.trim())
    .map((n) => ({ title: n?.title ?? "", text: n?.plainText ?? "" }));
}

/** Prova que recebe as questões novas (em vez de criar outra). */
export interface ExamTarget {
  exam: Exam;
  questions: ExamQuestion[];
}

export function NewExamDialog({
  start,
  onClose,
  target,
}: {
  /** `null` = fechado. */
  start: NewExamStart | { mode: null } | null;
  onClose: () => void;
  /** Com prova: as questões são acrescentadas a ela, e título/matéria/tempo não aparecem. */
  target?: ExamTarget;
}) {
  const { db } = useDatabase();
  const navigate = useNavigate();
  const { end } = useStudyDay();
  const subjects = useSubjects();
  const aiOn = useAiSettings((s) => aiReady(s));
  const decks = useLiveQuery(["decks", "cards"], (db) => listDecks(db, end), [end]);
  const notes = useLiveQuery(["notes"], listNotes);

  const [step, setStep] = useState<Step>({ kind: "choose" });
  const [common, setCommon] = useState<Common>({ title: "", subjectId: null, timeLimit: "" });
  const [deckId, setDeckId] = useState("");
  const [mode, setMode] = useState<QuestionMode>("mixed");
  const [count, setCount] = useState(10);
  const [optionCount, setOptionCount] = useState(4);
  const [difficulty, setDifficulty] = useState<ExamDifficulty>("media");
  const [source, setSource] = useState<AiSource>("notes");
  const [noteIds, setNoteIds] = useState<string[]>([]);
  const [noteFilter, setNoteFilter] = useState("");
  const [theme, setTheme] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<number | null>(null);

  const open = start !== null;
  // Ao abrir: começa no passo pedido (ex.: "Gerar prova" no baralho já vem com o baralho).
  // biome-ignore lint/correctness/useExhaustiveDependencies: só ao abrir
  useEffect(() => {
    if (!start) return;
    setError(null);
    if (target) {
      const e = target.exam;
      setCommon({
        title: e.title,
        subjectId: e.subjectId,
        timeLimit: e.timeLimitMin ? String(e.timeLimitMin) : "",
      });
      setDeckId(e.deckId ?? "");
      setSource(e.deckId ? "deck" : e.subjectId ? "subject" : "notes");
      setNoteIds(start.mode && "noteId" in start && start.noteId ? [start.noteId] : []);
      setTheme("");
      setNoteFilter("");
      setStep(start.mode ? { kind: "form", mode: start.mode } : { kind: "choose" });
      return;
    }
    setCommon({ title: "", subjectId: null, timeLimit: "" });
    setNoteIds(start.mode && "noteId" in start && start.noteId ? [start.noteId] : []);
    setTheme("");
    setNoteFilter("");
    if (start.mode && "deckId" in start && start.deckId) {
      setDeckId(start.deckId);
      setSource("deck");
      void getDeck(db, start.deckId).then((d) =>
        setCommon((c) => ({
          ...c,
          title: d ? `Prova: ${d.name}` : c.title,
          subjectId: d?.subjectId ?? null,
        })),
      );
    } else {
      setSource("notes");
    }
    if (start.mode && "noteId" in start && start.noteId) {
      void getNote(db, start.noteId).then((n) =>
        setCommon((c) => ({
          ...c,
          title: n?.title ? `Prova: ${n.title}` : c.title,
          subjectId: n?.subjectId ?? null,
        })),
      );
    }
    setStep(start.mode ? { kind: "form", mode: start.mode } : { kind: "choose" });
  }, [open]);

  const deckList = decks.data ?? [];
  const deck = deckList.find((d) => d.id === deckId);
  const childrenOf = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const s of subjects.list) {
      if (!s.parentId) continue;
      map.set(s.parentId, [...(map.get(s.parentId) ?? []), s.id]);
    }
    return map;
  }, [subjects.list]);

  const close = () => {
    if (step.kind === "generating") step.controller.abort();
    setStep({ kind: "choose" });
    onClose();
  };

  const timeLimitMin = () => {
    const n = Number(common.timeLimit.replace(",", "."));
    return common.timeLimit.trim() && n > 0 ? n : null;
  };

  const finish = async (
    questions: QuestionInput[],
    extra: { source: "manual" | "ai" | "deck"; deckId?: string | null },
  ) => {
    if (target) {
      await addQuestions(db, target.exam.id, questions);
      setStep({ kind: "choose" });
      onClose();
      useToast
        .getState()
        .show(
          `${plural(questions.length, "questão acrescentada", "questões acrescentadas")} à prova.`,
        );
      return;
    }
    const id = await createExam(db, {
      title: common.title,
      subjectId: common.subjectId,
      timeLimitMin: timeLimitMin(),
      questions,
      ...extra,
    });
    setStep({ kind: "choose" });
    onClose();
    navigate(`/provas/${id}`);
  };

  const fromDeck = async () => {
    if (!deckId) return setError("Escolha um baralho.");
    const cards = (await listCards(db, deckId))
      .map(cardSource)
      .filter((c): c is CardSource => c !== null);
    // Ao acrescentar, prefere os cards que ainda não viraram questão nesta prova.
    const used = new Set(target?.questions.map((q) => q.sourceCardId) ?? []);
    const fresh = cards.filter((c) => !used.has(c.cardId));
    if (target && fresh.length === 0)
      return setError("Todos os cards deste baralho já viraram questões desta prova.");
    const picked = shuffle(fresh).slice(0, Math.max(1, count));
    // O resto do baralho também serve de alternativas erradas.
    const generated = questionsFromCards([...picked, ...cards.filter((c) => !picked.includes(c))], {
      mode,
      optionCount,
    }).slice(0, picked.length);
    if (generated.length === 0)
      return setError("Este baralho não tem cards com pergunta e resposta.");
    await finish(generated.map(toInput), { source: "deck", deckId });
  };

  const withAi = async () => {
    const avoid = target?.questions.map((q) => q.prompt).filter(Boolean);
    let request: ExamRequest;
    let what: string;
    let noteId: string | null = null;
    if (source === "notes") {
      if (noteIds.length === 0) return setError("Escolha ao menos uma nota.");
      const full = await Promise.all(noteIds.map((id) => getNote(db, id)));
      const sources = full
        .filter((n) => n?.plainText.trim())
        .map((n) => ({ title: n?.title ?? "", text: n?.plainText ?? "" }));
      if (sources.length === 0) return setError("As notas escolhidas estão vazias.");
      request = { sources, theme, count, mode, difficulty, optionCount, avoid };
      what =
        noteIds.length === 1
          ? "o título e o texto da nota escolhida"
          : "o título e o texto das notas escolhidas";
      noteId = noteIds.length === 1 ? (noteIds[0] ?? null) : null;
    } else if (source === "deck") {
      if (!deckId) return setError("Escolha um baralho.");
      const text = cardsAsText(await listCards(db, deckId));
      if (!text) return setError("Este baralho está vazio.");
      request = {
        sources: [{ title: deck?.name ?? "Baralho", text }],
        theme,
        count,
        mode,
        difficulty,
        optionCount,
        avoid,
      };
      what = "o texto dos cards do baralho escolhido";
    } else if (source === "subject") {
      if (!common.subjectId) return setError("Escolha a matéria.");
      const sources = await subjectSources(db, common.subjectId, childrenOf);
      if (sources.length === 0) return setError("Esta matéria ainda não tem notas com texto.");
      request = { sources, theme, count, mode, difficulty, optionCount, avoid };
      what = "o texto das notas da matéria escolhida";
    } else {
      if (!theme.trim()) return setError("Escreva o tema da prova.");
      request = { sources: [], theme, count, mode, difficulty, optionCount, avoid };
      what = "o tema que você escreveu";
    }

    const controller = new AbortController();
    try {
      await ensureAiConsent("gerar-prova", "Gerar questões com IA", what);
      setStep({ kind: "generating", done: 0, total: count, controller });
      const questions = await generateExam(request, {
        signal: controller.signal,
        noteId,
        onProgress: (done) => setStep((s) => (s.kind === "generating" ? { ...s, done } : s)),
      });
      if (!target && !common.title.trim()) {
        setCommon((c) => ({
          ...c,
          title: theme.trim() ? `Prova: ${theme.trim().slice(0, 60)}` : "Prova gerada com IA",
        }));
      }
      setStep({
        kind: "review",
        questions: questions.map((q, i) => ({ ...q, checked: true, key: `q${i}` })),
      });
    } catch (e) {
      if (e instanceof AiError && e.code === "aborted") {
        setStep({ kind: "form", mode: "ai" });
        return;
      }
      setStep({ kind: "form", mode: "ai" });
      setError(e instanceof Error ? e.message : "Não foi possível gerar a prova.");
    }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (step.kind !== "form") return;
    setError(null);
    try {
      if (step.mode === "blank") await finish([], { source: "manual" });
      else if (step.mode === "deck") await fromDeck();
      else await withAi();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Algo deu errado.");
    }
  };

  const title =
    step.kind === "review"
      ? "Confira as questões"
      : step.kind === "generating"
        ? "Gerando a prova com IA…"
        : step.kind === "form"
          ? target
            ? {
                ai: "Acrescentar questões com IA",
                deck: "Acrescentar questões de um baralho",
                blank: "Nova questão",
              }[step.mode]
            : {
                ai: "Gerar prova com IA",
                deck: "Prova a partir de um baralho",
                blank: "Prova em branco",
              }[step.mode]
          : target
            ? "Acrescentar questões"
            : "Nova prova";

  const filteredNotes = (notes.data ?? []).filter(
    (n) =>
      noteIds.includes(n.id) ||
      !noteFilter.trim() ||
      n.title.toLowerCase().includes(noteFilter.trim().toLowerCase()),
  );

  const subjectField = (
    <Field label="Matéria">
      {(id) => (
        <SubjectSelect
          id={id}
          value={common.subjectId}
          onChange={(subjectId) => setCommon({ ...common, subjectId })}
        />
      )}
    </Field>
  );

  const commonFields = target ? (
    source === "subject" && step.kind === "form" && step.mode === "ai" ? (
      subjectField
    ) : null
  ) : (
    <>
      <Field label="Título">
        {(id) => (
          <Input
            id={id}
            value={common.title}
            maxLength={120}
            placeholder="Ex.: Simulado de Biologia"
            onChange={(e) => setCommon({ ...common, title: e.target.value })}
          />
        )}
      </Field>
      <div className="grid grid-cols-2 gap-3">
        {subjectField}
        <Field label="Tempo (min)" hint="Vazio = sem tempo">
          {(id) => (
            <Input
              id={id}
              type="number"
              inputMode="numeric"
              min={1}
              max={1440}
              value={common.timeLimit}
              placeholder="Sem tempo"
              onChange={(e) => setCommon({ ...common, timeLimit: e.target.value })}
            />
          )}
        </Field>
      </div>
    </>
  );

  const questionFields = (max: number) => (
    <div className="grid grid-cols-2 gap-3">
      <Field label="Questões">
        {(id) => (
          <Input
            id={id}
            type="number"
            inputMode="numeric"
            min={1}
            max={max}
            value={count}
            onChange={(e) => setCount(Math.min(max, Math.max(1, Number(e.target.value) || 1)))}
          />
        )}
      </Field>
      <Field label="Tipos">
        {(id) => (
          <Select id={id} value={mode} onChange={(e) => setMode(e.target.value as QuestionMode)}>
            {Object.entries(MODES).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
        )}
      </Field>
      {mode !== "essay" && (
        <Field label="Alternativas">
          {(id) => (
            <Select
              id={id}
              value={optionCount}
              onChange={(e) => setOptionCount(Number(e.target.value))}
            >
              <option value={4}>4 (A a D)</option>
              <option value={5}>5 (A a E)</option>
            </Select>
          )}
        </Field>
      )}
    </div>
  );

  const deckSelect = (
    <Field label="Baralho">
      {(id) => (
        <Select
          id={id}
          value={deckId}
          onChange={(e) => {
            const d = deckList.find((x) => x.id === e.target.value);
            setDeckId(e.target.value);
            if (d) {
              setCommon((c) => ({
                ...c,
                title: c.title || `Prova: ${d.name}`,
                subjectId: c.subjectId ?? d.subjectId,
              }));
              setCount((n) => Math.min(n, Math.max(1, d.total)));
            }
          }}
        >
          <option value="">Escolha…</option>
          {deckList.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name} ({d.total})
            </option>
          ))}
        </Select>
      )}
    </Field>
  );

  let body: ReactNode;
  if (step.kind === "choose") {
    body = (
      <div className="grid gap-2">
        <Choice
          icon={<Sparkles size={20} aria-hidden />}
          title="Gerar com IA"
          text={
            aiOn
              ? "A partir de notas, de um baralho, de uma matéria ou de um tema. Você confere antes de salvar."
              : "Configure a IA em Ajustes › Inteligência artificial para usar."
          }
          onClick={() => setStep({ kind: "form", mode: "ai" })}
        />
        <Choice
          icon={<Layers size={20} aria-hidden />}
          title="A partir de um baralho"
          text="Sem IA: os cards viram questões; as alternativas erradas saem de outros cards."
          onClick={() => setStep({ kind: "form", mode: "deck" })}
        />
        <Choice
          icon={<Pencil size={20} aria-hidden />}
          title="Em branco"
          text="Você escreve as questões."
          onClick={() => setStep({ kind: "form", mode: "blank" })}
        />
        <DialogActions>
          <Button onClick={close}>Cancelar</Button>
        </DialogActions>
      </div>
    );
  } else if (step.kind === "form") {
    body = (
      <form className="grid gap-4" onSubmit={submit}>
        {step.mode === "deck" && (
          <>
            {deckSelect}
            {questionFields(Math.max(1, Math.min(200, deck?.total ?? 200)))}
          </>
        )}
        {step.mode === "ai" && (
          <>
            {!aiOn && (
              <p className="rounded-lg bg-bg p-3 text-sm text-muted">
                A IA não está configurada. Abra Ajustes › Inteligência artificial e volte aqui.
              </p>
            )}
            <Field label="De onde vêm as questões">
              {(id) => (
                <Select
                  id={id}
                  value={source}
                  onChange={(e) => setSource(e.target.value as AiSource)}
                >
                  <option value="notes">De notas</option>
                  <option value="deck">De um baralho</option>
                  <option value="subject">Das notas de uma matéria</option>
                  <option value="theme">De um tema</option>
                </Select>
              )}
            </Field>
            {source === "notes" && (
              <fieldset className="grid gap-2">
                <legend className="mb-1.5 text-sm font-medium">
                  Notas{" "}
                  <span className="font-normal text-muted">
                    ({noteIds.length} escolhidas, até 5)
                  </span>
                </legend>
                <Input
                  value={noteFilter}
                  aria-label="Filtrar notas"
                  placeholder="Filtrar notas…"
                  onChange={(e) => setNoteFilter(e.target.value)}
                />
                <ul className="grid max-h-48 gap-1 overflow-y-auto rounded-lg border border-line p-1">
                  {filteredNotes.slice(0, 60).map((n) => {
                    const checked = noteIds.includes(n.id);
                    return (
                      <li key={n.id}>
                        <label className="flex min-h-10 cursor-pointer items-center gap-2 rounded-md px-2 text-sm hover:bg-bg">
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={!checked && noteIds.length >= 5}
                            onChange={() =>
                              setNoteIds((ids) =>
                                checked ? ids.filter((x) => x !== n.id) : [...ids, n.id],
                              )
                            }
                          />
                          <span className="truncate">{n.title || "Sem título"}</span>
                        </label>
                      </li>
                    );
                  })}
                  {filteredNotes.length === 0 && (
                    <li className="p-2 text-sm text-muted">Nenhuma nota encontrada.</li>
                  )}
                </ul>
              </fieldset>
            )}
            {source === "deck" && deckSelect}
            <Field
              label={source === "theme" ? "Tema" : "Foco (opcional)"}
              hint={
                source === "theme"
                  ? "Ex.: Revolução Francesa, causas e consequências"
                  : "Para cobrar só uma parte do material."
              }
            >
              {(id) => (
                <Textarea
                  id={id}
                  rows={2}
                  value={theme}
                  maxLength={500}
                  onChange={(e) => setTheme(e.target.value)}
                />
              )}
            </Field>
            {questionFields(EXAM_MAX_QUESTIONS)}
            <Field label="Dificuldade">
              {(id) => (
                <Select
                  id={id}
                  value={difficulty}
                  onChange={(e) => setDifficulty(e.target.value as ExamDifficulty)}
                >
                  <option value="facil">Fácil</option>
                  <option value="media">Média</option>
                  <option value="dificil">Difícil</option>
                </Select>
              )}
            </Field>
          </>
        )}
        {commonFields}
        {source === "subject" && step.mode === "ai" && !common.subjectId && (
          <p className="text-xs text-muted">
            Escolha a matéria acima: as notas dela vão para a IA.
          </p>
        )}
        {error && (
          <p className="text-sm text-danger" role="alert">
            {error}
          </p>
        )}
        <DialogActions>
          <Button onClick={() => (start?.mode ? close() : setStep({ kind: "choose" }))}>
            {start?.mode ? "Cancelar" : "Voltar"}
          </Button>
          <Button type="submit" variant="primary" disabled={step.mode === "ai" && !aiOn}>
            {step.mode === "ai"
              ? "Gerar questões"
              : target
                ? "Acrescentar questões"
                : "Criar prova"}
          </Button>
        </DialogActions>
      </form>
    );
  } else if (step.kind === "generating") {
    body = (
      <div className="grid gap-3">
        <p className="text-sm text-muted">
          A IA está preparando as questões ({step.done} de {step.total}). Você confere todas antes
          de salvar.
        </p>
        <progress
          className="w-full"
          aria-label="Gerando questões"
          value={step.done}
          max={step.total}
        />
        <DialogActions>
          <Button onClick={() => step.controller.abort()}>Cancelar</Button>
        </DialogActions>
      </div>
    );
  } else {
    const checked = step.questions.filter((q) => q.checked);
    body = (
      <div className="grid gap-3">
        <p className="text-sm text-muted">
          Desmarque o que não quiser e toque numa questão para editar. A IA pode errar: confira a
          alternativa certa.
        </p>
        <ul className="grid max-h-[50dvh] gap-2 overflow-y-auto">
          {step.questions.map((q, i) => (
            <li key={q.key} className="flex items-start gap-3 rounded-xl border border-line p-3">
              <input
                type="checkbox"
                className="mt-1"
                aria-label={`Incluir a questão ${i + 1}`}
                checked={q.checked}
                onChange={(e) =>
                  setStep({
                    kind: "review",
                    questions: step.questions.map((x, j) =>
                      j === i ? { ...x, checked: e.target.checked } : x,
                    ),
                  })
                }
              />
              <button
                type="button"
                className="min-w-0 flex-1 text-left"
                onClick={() => setEditing(i)}
              >
                <p className="text-xs text-muted">
                  {i + 1}. {typeLabel(q.type)}
                </p>
                <p className="line-clamp-3 text-sm">{q.prompt}</p>
                <p className="mt-1 truncate text-xs text-ok">
                  {q.type === "multiple"
                    ? `✓ ${q.options.find((o) => o.id === q.correctOptionId)?.text ?? ""}`
                    : q.expectedAnswer}
                </p>
              </button>
            </li>
          ))}
        </ul>
        {commonFields}
        <DialogActions>
          <Button onClick={close}>Descartar</Button>
          <Button
            variant="primary"
            disabled={checked.length === 0}
            onClick={() =>
              void finish(checked.map(toInput), {
                source: "ai",
                deckId: source === "deck" ? deckId : null,
              })
            }
          >
            {target
              ? `Acrescentar ${plural(checked.length, "questão", "questões")}`
              : `Criar prova com ${plural(checked.length, "questão", "questões")}`}
          </Button>
        </DialogActions>
        <QuestionEditor
          open={editing !== null}
          onClose={() => setEditing(null)}
          question={
            editing !== null && step.questions[editing]
              ? toInput(step.questions[editing])
              : undefined
          }
          onSave={(input) =>
            setStep({
              kind: "review",
              questions: step.questions.map((x, j) =>
                j === editing
                  ? {
                      ...x,
                      ...input,
                      options: input.options ?? [],
                      correctOptionId: input.correctOptionId ?? null,
                      expectedAnswer: input.expectedAnswer ?? null,
                      explanation: input.explanation ?? null,
                      points: input.points ?? 1,
                      imageAssetId: input.imageAssetId ?? null,
                    }
                  : x,
              ),
            })
          }
        />
      </div>
    );
  }

  return (
    <Dialog open={open} onClose={close} title={title}>
      {body}
    </Dialog>
  );
}

function Choice({
  icon,
  title,
  text,
  onClick,
}: {
  icon: ReactNode;
  title: string;
  text: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex items-start gap-3 rounded-xl border border-line bg-surface p-4 text-left hover:bg-bg"
    >
      <span className="mt-0.5 text-accent">{icon}</span>
      <span>
        <span className="block font-medium">{title}</span>
        <span className="block text-sm text-muted">{text}</span>
      </span>
    </button>
  );
}
