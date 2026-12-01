import {
  addQuestion,
  deleteExam,
  deleteQuestion,
  duplicateExam,
  type ExamQuestion,
  getExam,
  listAttempts,
  listQuestions,
  moveQuestion,
  updateExam,
  updateQuestion,
} from "@estudarella/db";
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ImageIcon,
  Layers,
  Pencil,
  Play,
  Plus,
  Sparkles,
} from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { Card, PageTitle } from "../components/Card";
import { SubjectSelect } from "../components/SubjectSelect";
import { useToast } from "../components/Toast";
import {
  Button,
  ConfirmDialog,
  Dialog,
  DialogActions,
  EmptyState,
  Field,
  IconButton,
  Input,
  Menu,
} from "../components/ui";
import { useDatabase } from "../data/DatabaseProvider";
import { useSubjects } from "../data/hooks";
import { useLiveQuery } from "../data/useLiveQuery";
import { formatGrade, gradeOf, startAttempt } from "../features/exams/attempts";
import { NewExamDialog, type NewExamMode } from "../features/exams/NewExamDialog";
import { letter, QuestionEditor } from "../features/exams/QuestionEditor";
import { plural, typeLabel } from "../features/exams/QuestionView";

const dateFormat = new Intl.DateTimeFormat("pt-BR", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});

const minutesOf = (ms: number) => Math.max(1, Math.round(ms / 60_000));

export function Prova() {
  const { id = "" } = useParams();
  const { db } = useDatabase();
  const navigate = useNavigate();
  const subjects = useSubjects();
  const exam = useLiveQuery(["exams"], (db) => getExam(db, id), [id]);
  const questions = useLiveQuery(["exam_questions"], (db) => listQuestions(db, id), [id]);
  const attempts = useLiveQuery(["exam_attempts"], (db) => listAttempts(db, id), [id]);
  const [editing, setEditing] = useState<ExamQuestion | "new" | null>(null);
  const [removing, setRemoving] = useState<ExamQuestion | "exam" | null>(null);
  const [settings, setSettings] = useState(false);
  const [adding, setAdding] = useState<NewExamMode | null>(null);
  const [starting, setStarting] = useState(false);

  if (exam.loading) return null;
  if (!exam.data) {
    return <EmptyState title="Prova não encontrada" action={<Link to="/provas">Voltar</Link>} />;
  }

  const e = exam.data;
  const list = questions.data ?? [];
  const history = attempts.data ?? [];
  const open = history.find((a) => a.status === "in_progress");
  const totalPoints = list.reduce((n, q) => n + q.points, 0);
  const subject = e.subjectId ? subjects.byId.get(e.subjectId)?.name : null;

  const start = async () => {
    if (open) return navigate(`/provas/tentativas/${open.id}`);
    setStarting(true);
    try {
      const attemptId = await startAttempt(db, id);
      navigate(`/provas/tentativas/${attemptId}`);
    } catch (err) {
      useToast.getState().show(err instanceof Error ? err.message : "Não deu para começar.");
    } finally {
      setStarting(false);
    }
  };

  return (
    <>
      <Link
        to="/provas"
        className="mb-4 inline-flex min-h-9 items-center gap-1.5 text-sm text-muted hover:text-fg"
      >
        <ArrowLeft size={16} aria-hidden />
        Provas
      </Link>
      <div className="flex items-start justify-between gap-2">
        <PageTitle
          subtitle={[
            subject,
            plural(list.length, "questão", "questões"),
            totalPoints !== list.length ? `${formatGrade(totalPoints)} pontos` : null,
            e.timeLimitMin ? `${e.timeLimitMin} min` : "sem tempo",
            e.settings.shuffleQuestions || e.settings.shuffleOptions ? "embaralhada" : null,
          ]
            .filter(Boolean)
            .join(" · ")}
        >
          {e.title}
        </PageTitle>
        <div className="flex shrink-0 items-center">
          <IconButton label="Editar a prova" onClick={() => setSettings(true)}>
            <Pencil size={18} aria-hidden />
          </IconButton>
          <Menu
            label="Ações da prova"
            items={[
              { label: "Editar título, matéria e tempo", onSelect: () => setSettings(true) },
              {
                label: "Duplicar prova",
                onSelect: async () => navigate(`/provas/${await duplicateExam(db, id)}`),
              },
              { label: "Excluir prova", danger: true, onSelect: () => setRemoving("exam") },
            ]}
          />
        </div>
      </div>

      <div className="mb-6 flex flex-wrap gap-2">
        <Button variant="primary" onClick={start} disabled={list.length === 0 || starting}>
          <Play size={18} aria-hidden />
          {open ? "Continuar a prova" : "Começar"}
        </Button>
        <Button onClick={() => setEditing("new")}>
          <Plus size={18} aria-hidden />
          Questão
        </Button>
        <Button onClick={() => setAdding("ai")}>
          <Sparkles size={18} aria-hidden />
          Gerar com IA
        </Button>
        <Button onClick={() => setAdding("deck")}>
          <Layers size={18} aria-hidden />
          Do baralho
        </Button>
      </div>

      {list.length === 0 ? (
        <EmptyState
          title="Prova sem questões"
          action={
            <div className="flex flex-wrap justify-center gap-2">
              <Button variant="primary" onClick={() => setEditing("new")}>
                Escrever a primeira questão
              </Button>
              <Button onClick={() => setAdding("ai")}>Gerar com IA</Button>
            </div>
          }
        />
      ) : (
        <ol className="grid gap-2" aria-label="Questões">
          {list.map((q, i) => (
            <li
              key={q.id}
              className="flex items-start gap-2 rounded-xl border border-line bg-surface p-3"
            >
              <span className="mt-0.5 w-6 shrink-0 text-sm font-semibold text-muted">{i + 1}.</span>
              <button
                type="button"
                className="min-w-0 flex-1 text-left"
                onClick={() => setEditing(q)}
              >
                <p className="text-xs text-muted">
                  {typeLabel(q.type)}
                  {q.points !== 1 && ` · peso ${formatGrade(q.points)}`}
                </p>
                <p className="line-clamp-2 text-sm font-medium">
                  {q.imageAssetId && (
                    <ImageIcon
                      size={14}
                      className="mr-1 inline text-muted"
                      aria-label="Com imagem"
                    />
                  )}
                  {q.prompt || "(imagem)"}
                </p>
                <p className="mt-0.5 truncate text-xs text-ok">
                  {q.type === "multiple"
                    ? (() => {
                        const n = q.options.findIndex((o) => o.id === q.correctOptionId);
                        return `${letter(n)}) ${q.options[n]?.text ?? ""}`;
                      })()
                    : q.expectedAnswer}
                </p>
              </button>
              <div className="flex shrink-0 items-center">
                <IconButton
                  label="Subir questão"
                  disabled={i === 0}
                  onClick={() => moveQuestion(db, q.id, -1)}
                >
                  <ArrowUp size={16} aria-hidden />
                </IconButton>
                <IconButton
                  label="Descer questão"
                  disabled={i === list.length - 1}
                  onClick={() => moveQuestion(db, q.id, 1)}
                >
                  <ArrowDown size={16} aria-hidden />
                </IconButton>
                <Menu
                  label="Ações da questão"
                  items={[
                    { label: "Editar", onSelect: () => setEditing(q) },
                    {
                      label: "Duplicar",
                      onSelect: () => void addQuestion(db, id, q),
                    },
                    { label: "Excluir", danger: true, onSelect: () => setRemoving(q) },
                  ]}
                />
              </div>
            </li>
          ))}
        </ol>
      )}

      {history.some((a) => a.status !== "in_progress") && (
        <div className="mt-6">
          <Card title="Tentativas">
            <ul className="grid gap-1" aria-label="Tentativas">
              {history
                .filter((a) => a.status !== "in_progress")
                .map((a) => {
                  const grade = gradeOf(a.score, a.maxScore);
                  return (
                    <li key={a.id}>
                      <Link
                        to={`/provas/tentativas/${a.id}`}
                        className="flex min-h-11 items-center justify-between gap-3 rounded-lg px-2 hover:bg-bg"
                      >
                        <span className="text-sm">
                          {dateFormat.format(a.startedAt)}
                          <span className="text-muted">
                            {" "}
                            · {minutesOf((a.finishedAt ?? a.startedAt) - a.startedAt)} min
                            {a.order.questions.length !== list.length &&
                              ` · ${plural(a.order.questions.length, "questão", "questões")}`}
                          </span>
                        </span>
                        <span className="text-sm font-semibold tabular-nums">
                          {a.status === "grading" ? (
                            <span className="font-normal text-accent">corrigir</span>
                          ) : grade === null ? (
                            "—"
                          ) : (
                            formatGrade(grade)
                          )}
                        </span>
                      </Link>
                    </li>
                  );
                })}
            </ul>
          </Card>
        </div>
      )}

      <QuestionEditor
        open={editing !== null}
        onClose={() => setEditing(null)}
        question={editing === "new" || editing === null ? undefined : editing}
        onSave={async (input) => {
          if (editing === "new") await addQuestion(db, id, input);
          else if (editing) await updateQuestion(db, editing.id, input);
        }}
      />

      <NewExamDialog
        start={adding ? { mode: adding } : null}
        onClose={() => setAdding(null)}
        target={{ exam: e, questions: list }}
      />

      <ExamSettingsDialog
        open={settings}
        onClose={() => setSettings(false)}
        initial={{
          title: e.title,
          subjectId: e.subjectId,
          timeLimit: e.timeLimitMin ? String(e.timeLimitMin) : "",
          shuffleQuestions: e.settings.shuffleQuestions,
          shuffleOptions: e.settings.shuffleOptions,
        }}
        onSave={async (v) => {
          const n = Number(v.timeLimit.replace(",", "."));
          await updateExam(db, id, {
            title: v.title,
            subjectId: v.subjectId,
            timeLimitMin: v.timeLimit.trim() && n > 0 ? n : null,
            settings: { shuffleQuestions: v.shuffleQuestions, shuffleOptions: v.shuffleOptions },
          });
        }}
      />

      <ConfirmDialog
        open={removing !== null}
        onClose={() => setRemoving(null)}
        title={removing === "exam" ? "Excluir esta prova?" : "Excluir esta questão?"}
        message={
          removing === "exam"
            ? "As questões e as tentativas dela deixam de aparecer. Os cards não mudam."
            : "Ela continua aparecendo nas tentativas que já foram feitas."
        }
        confirmLabel="Excluir"
        onConfirm={async () => {
          if (removing === "exam") {
            await deleteExam(db, id);
            navigate("/provas");
          } else if (removing) {
            await deleteQuestion(db, removing.id);
          }
        }}
      />
    </>
  );
}

interface SettingsValue {
  title: string;
  subjectId: string | null;
  timeLimit: string;
  shuffleQuestions: boolean;
  shuffleOptions: boolean;
}

function ExamSettingsDialog({
  open,
  onClose,
  initial,
  onSave,
}: {
  open: boolean;
  onClose: () => void;
  initial: SettingsValue;
  onSave: (value: SettingsValue) => Promise<void>;
}) {
  const [form, setForm] = useState(initial);
  // biome-ignore lint/correctness/useExhaustiveDependencies: recomeça ao abrir
  useEffect(() => {
    if (open) setForm(initial);
  }, [open]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    await onSave(form);
    onClose();
  };

  return (
    <Dialog open={open} onClose={onClose} title="Editar a prova">
      <form className="grid gap-4" onSubmit={submit}>
        <Field label="Título">
          {(fid) => (
            <Input
              id={fid}
              value={form.title}
              maxLength={120}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
            />
          )}
        </Field>
        <Field label="Matéria">
          {(fid) => (
            <SubjectSelect
              id={fid}
              value={form.subjectId}
              onChange={(subjectId) => setForm({ ...form, subjectId })}
            />
          )}
        </Field>
        <Field
          label="Tempo (minutos)"
          hint="Vazio = sem tempo. Com tempo, o relógio continua correndo com o app fechado e a prova é entregue sozinha ao acabar."
        >
          {(fid) => (
            <Input
              id={fid}
              type="number"
              inputMode="numeric"
              min={1}
              max={1440}
              className="max-w-32"
              placeholder="Sem tempo"
              value={form.timeLimit}
              onChange={(e) => setForm({ ...form, timeLimit: e.target.value })}
            />
          )}
        </Field>
        <label className="flex min-h-11 items-center gap-3 text-sm">
          <input
            type="checkbox"
            checked={form.shuffleQuestions}
            onChange={(e) => setForm({ ...form, shuffleQuestions: e.target.checked })}
          />
          Embaralhar a ordem das questões
        </label>
        <label className="flex min-h-11 items-center gap-3 text-sm">
          <input
            type="checkbox"
            checked={form.shuffleOptions}
            onChange={(e) => setForm({ ...form, shuffleOptions: e.target.checked })}
          />
          Embaralhar as alternativas
        </label>
        <DialogActions>
          <Button onClick={onClose}>Cancelar</Button>
          <Button type="submit" variant="primary">
            Salvar
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
