import { useEffect } from "react";
import { Link, useParams } from "react-router";
import { EmptyState } from "../components/ui";
import { useDatabase } from "../data/DatabaseProvider";
import { useLiveQuery } from "../data/useLiveQuery";
import { loadAttempt, submitExpired } from "../features/exams/attempts";
import { ExamResult } from "../features/exams/ExamResult";
import { TakeExam } from "../features/exams/TakeExam";

/** Uma tentativa: fazendo a prova (em andamento) ou o resultado (entregue). */
export function Tentativa() {
  const { id = "" } = useParams();
  const { db } = useDatabase();
  const loaded = useLiveQuery(
    ["exams", "exam_questions", "exam_attempts", "exam_answers"],
    (db) => loadAttempt(db, id),
    [id],
  );

  // Voltou depois do prazo (app fechado): entrega antes de mostrar.
  useEffect(() => {
    void submitExpired(db);
  }, [db]);

  // Trocou de tentativa (ex.: "Refazer"): espera a nova em vez de mostrar a anterior.
  if (loaded.data && loaded.data.attempt.id !== id) return null;
  if (loaded.loading && !loaded.data) return null;
  if (!loaded.data) {
    return (
      <EmptyState title="Prova não encontrada" action={<Link to="/provas">Voltar</Link>}>
        Ela pode ter sido excluída.
      </EmptyState>
    );
  }
  return loaded.data.attempt.status === "in_progress" ? (
    <TakeExam key={loaded.data.attempt.id} loaded={loaded.data} />
  ) : (
    <ExamResult loaded={loaded.data} />
  );
}
