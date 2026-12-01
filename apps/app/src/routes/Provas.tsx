import { formatClock, remainingMs } from "@estudarella/core";
import { listExams } from "@estudarella/db";
import { Clock, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { PageTitle } from "../components/Card";
import { Button, EmptyState } from "../components/ui";
import { useDatabase } from "../data/DatabaseProvider";
import { useSubjects } from "../data/hooks";
import { useLiveQuery } from "../data/useLiveQuery";
import { formatGrade, gradeOf, submitExpired } from "../features/exams/attempts";
import { NewExamDialog, type NewExamStart } from "../features/exams/NewExamDialog";
import { plural } from "../features/exams/QuestionView";

const dateFormat = new Intl.DateTimeFormat("pt-BR", { day: "numeric", month: "short" });

export function Provas() {
  const { db } = useDatabase();
  const navigate = useNavigate();
  const subjects = useSubjects();
  const [params, setParams] = useSearchParams();
  const exams = useLiveQuery(["exams", "exam_questions", "exam_attempts"], listExams);
  const [creating, setCreating] = useState<NewExamStart | { mode: null } | null>(null);
  const [now, setNow] = useState(Date.now());

  // Prova que passou do prazo com o app fechado: entrega ao abrir a lista.
  useEffect(() => {
    void submitExpired(db);
  }, [db]);

  // Pedido vindo de outra tela (ex.: "Gerar prova" no baralho ou na nota).
  useEffect(() => {
    const nova = params.get("nova");
    if (!nova) return;
    const baralho = params.get("baralho") ?? undefined;
    const nota = params.get("nota") ?? undefined;
    setCreating({
      mode: nova === "ia" ? "ai" : nova === "baralho" ? "deck" : "blank",
      ...(baralho ? { deckId: baralho } : {}),
      ...(nota ? { noteId: nota } : {}),
    });
    setParams({}, { replace: true });
  }, [params, setParams]);

  const list = exams.data ?? [];
  const running = list.filter((e) => e.inProgress);
  const ticking = running.some((e) => e.inProgress?.deadline);
  useEffect(() => {
    if (!ticking) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [ticking]);

  return (
    <>
      <div className="flex items-start justify-between gap-3">
        <PageTitle subtitle="Simulados com múltipla escolha e dissertativas. Não mudam a revisão dos cards.">
          Provas
        </PageTitle>
        <Button variant="primary" onClick={() => setCreating({ mode: null })}>
          <Plus size={18} aria-hidden />
          Nova prova
        </Button>
      </div>

      {running.map((e) => {
        const left = remainingMs(e.inProgress?.deadline ?? null, now);
        return (
          <Link
            key={`run-${e.id}`}
            to={`/provas/tentativas/${e.inProgress?.id}`}
            className="mb-3 flex min-h-12 items-center justify-between gap-3 rounded-xl bg-accent px-4 py-3 font-medium text-accent-fg"
          >
            <span className="truncate">Continuar: {e.title}</span>
            {left !== null && (
              <span className="inline-flex shrink-0 items-center gap-1 tabular-nums">
                <Clock size={16} aria-hidden />
                {formatClock(left)}
              </span>
            )}
          </Link>
        );
      })}

      {exams.loading ? null : list.length === 0 ? (
        <EmptyState
          title="Nenhuma prova ainda"
          action={
            <Button variant="primary" onClick={() => setCreating({ mode: null })}>
              Criar a primeira prova
            </Button>
          }
        >
          Gere com IA a partir das suas notas, monte a partir de um baralho ou escreva as questões.
        </EmptyState>
      ) : (
        <ul className="grid gap-2" aria-label="Provas">
          {list.map((exam) => {
            const grade = exam.last ? gradeOf(exam.last.score, exam.last.maxScore) : null;
            const subject = exam.subjectId ? subjects.byId.get(exam.subjectId)?.name : null;
            return (
              <li key={exam.id}>
                <button
                  type="button"
                  onClick={() => navigate(`/provas/${exam.id}`)}
                  className="flex w-full items-center gap-3 rounded-xl border border-line bg-surface p-4 text-left hover:bg-bg"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{exam.title}</span>
                    <span className="mt-0.5 block text-xs text-muted">
                      {[
                        subject,
                        plural(exam.questionCount, "questão", "questões"),
                        exam.timeLimitMin ? `${exam.timeLimitMin} min` : "sem tempo",
                        exam.last?.finishedAt
                          ? `feita em ${dateFormat.format(exam.last.finishedAt)}`
                          : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </span>
                  {exam.last && (
                    <span className="shrink-0 text-right">
                      <span className="block text-lg font-semibold tabular-nums">
                        {grade === null ? "—" : formatGrade(grade)}
                      </span>
                      <span className="block text-xs text-muted">
                        {exam.last.status === "grading" ? "a corrigir" : "última nota"}
                      </span>
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      )}

      <NewExamDialog start={creating} onClose={() => setCreating(null)} />
    </>
  );
}
