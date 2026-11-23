import { listChatSessions } from "@estudarella/db";
import { MessagesSquare } from "lucide-react";
import { Link } from "react-router";
import { useLiveQuery } from "../../data/useLiveQuery";
import { useChat } from "./store";

/** Atalho para continuar a última conversa (no widget do Início). */
export function LastChat() {
  const last = useLiveQuery(["chat_sessions"], (db) => listChatSessions(db, { limit: 1 }));
  const session = last.data?.[0];
  if (!session) return null;
  return (
    <div className="flex items-center gap-3 text-sm">
      <button
        type="button"
        className="inline-flex min-h-9 min-w-0 items-center gap-1.5 text-muted hover:text-fg"
        onClick={() => useChat.getState().open({ sessionId: session.id })}
      >
        <MessagesSquare size={16} aria-hidden className="shrink-0" />
        <span className="truncate">Continuar: {session.title || "Nova conversa"}</span>
      </button>
      <Link to="/conversas" className="ml-auto shrink-0 text-xs font-medium text-accent">
        Todas
      </Link>
    </div>
  );
}
