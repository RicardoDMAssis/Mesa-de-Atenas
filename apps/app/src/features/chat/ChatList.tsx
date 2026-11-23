import {
  type ChatSession,
  deleteChatSessions,
  listChatSessions,
  renameChatSession,
} from "@estudarella/db";
import { Plus, Search } from "lucide-react";
import { useState } from "react";
import { Button, ConfirmDialog, Input, Menu, PromptDialog } from "../../components/ui";
import { useDatabase } from "../../data/DatabaseProvider";
import { useLiveQuery } from "../../data/useLiveQuery";
import { useChat } from "./store";

function when(at: number): string {
  const d = new Date(at);
  const today = new Date();
  const yesterday = new Date(Date.now() - 86_400_000);
  if (d.toDateString() === today.toDateString()) {
    return d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  }
  if (d.toDateString() === yesterday.toDateString()) return "ontem";
  return d.toLocaleDateString("pt-BR", { day: "numeric", month: "short" });
}

/** Lista de conversas: buscar, abrir, renomear, apagar. */
export function ChatList({ onOpen }: { onOpen: (id: string | null) => void }) {
  const { db } = useDatabase();
  const [query, setQuery] = useState("");
  const sessions = useLiveQuery(
    ["chat_sessions", "chat_messages"],
    (db) => listChatSessions(db, { query }),
    [query],
  );
  const current = useChat((s) => s.sessionId);
  const [renaming, setRenaming] = useState<ChatSession | null>(null);
  const [removing, setRemoving] = useState<ChatSession | "all" | null>(null);
  const items = sessions.data ?? [];

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="chat-list">
      <div className="grid gap-2 border-b border-line p-3">
        <Button variant="primary" onClick={() => onOpen(null)}>
          <Plus size={16} aria-hidden />
          Nova conversa
        </Button>
        <div className="relative">
          <Search
            size={16}
            className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted"
            aria-hidden
          />
          <Input
            aria-label="Buscar nas conversas"
            placeholder="Buscar nas conversas"
            className="pl-9"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      </div>
      <ul className="flex-1 overflow-y-auto p-2">
        {items.length === 0 && (
          <li className="p-3 text-sm text-muted">
            {query ? "Nada encontrado." : "Nenhuma conversa ainda."}
          </li>
        )}
        {items.map((s) => (
          <li
            key={s.id}
            className={`flex items-center gap-1 rounded-lg ${s.id === current ? "bg-accent-soft" : "hover:bg-bg"}`}
          >
            <button
              type="button"
              className="min-h-11 min-w-0 flex-1 px-3 py-2 text-left"
              onClick={() => onOpen(s.id)}
              aria-current={s.id === current ? "true" : undefined}
            >
              <span className="block truncate text-sm">{s.title || "Nova conversa"}</span>
              <span className="block text-xs text-muted">{when(s.lastMessageAt)}</span>
            </button>
            <Menu
              label={`Ações da conversa ${s.title || "Nova conversa"}`}
              items={[
                { label: "Renomear", onSelect: () => setRenaming(s) },
                { label: "Apagar", danger: true, onSelect: () => setRemoving(s) },
              ]}
            />
          </li>
        ))}
      </ul>
      {items.length > 0 && !query && (
        <button
          type="button"
          className="min-h-10 border-t border-line text-xs text-muted hover:text-danger"
          onClick={() => setRemoving("all")}
        >
          Apagar todas as conversas
        </button>
      )}

      <PromptDialog
        open={renaming !== null}
        onClose={() => setRenaming(null)}
        title="Renomear conversa"
        label="Nome"
        initial={renaming?.title ?? ""}
        onSubmit={async (value) => {
          if (renaming) await renameChatSession(db, renaming.id, value);
          setRenaming(null);
        }}
      />
      <ConfirmDialog
        open={removing !== null}
        onClose={() => setRemoving(null)}
        title={removing === "all" ? "Apagar todas as conversas?" : "Apagar a conversa?"}
        message={
          removing === "all"
            ? "Todas as conversas com o mascote serão apagadas deste aparelho."
            : `“${removing?.title || "Nova conversa"}” será apagada.`
        }
        confirmLabel="Apagar"
        onConfirm={async () => {
          const ids = removing === "all" ? undefined : removing ? [removing.id] : [];
          await deleteChatSessions(db, ids);
          const open = useChat.getState().sessionId;
          if (removing === "all" || (removing && removing.id === open)) {
            useChat.getState().set({ sessionId: null });
          }
          setRemoving(null);
        }}
      />
    </div>
  );
}
