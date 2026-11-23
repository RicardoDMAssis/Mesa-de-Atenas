import { ArrowLeft, Plus } from "lucide-react";
import { useEffect } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { IconButton } from "../components/ui";
import { ChatList } from "../features/chat/ChatList";
import {
  AutoSpeakToggle,
  ChatAvatar,
  useChatPersona,
  useSessionTitle,
} from "../features/chat/ChatPanel";
import { ChatView } from "../features/chat/ChatView";
import { useChat } from "../features/chat/store";

/**
 * Conversas com o mascote em tamanho cheio, como no ChatGPT/Gemini: lista à esquerda e
 * conversa à direita no computador; no celular, a lista e depois a conversa.
 */
export function Conversas() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { name } = useChatPersona();
  const title = useSessionTitle();
  const current = useChat((s) => s.sessionId);

  // O endereço manda: /conversas/:id abre aquela; /conversas/nova começa uma nova.
  useEffect(() => {
    if (id) useChat.getState().set({ sessionId: id === "nova" ? null : id, error: null });
  }, [id]);
  // A primeira mensagem de uma conversa nova cria a conversa: o endereço acompanha. Lê o estado
  // atual (não o desta renderização), que o efeito acima acabou de limpar ao entrar em "nova".
  // biome-ignore lint/correctness/useExhaustiveDependencies: `current` só dispara a conferência
  useEffect(() => {
    const created = useChat.getState().sessionId;
    if (id === "nova" && created) navigate(`/conversas/${created}`, { replace: true });
  }, [id, current, navigate]);

  const open = (sessionId: string | null) => navigate(`/conversas/${sessionId ?? "nova"}`);
  const showingChat = Boolean(id);

  return (
    <div className="-mx-4 -my-6 grid h-[calc(100dvh-3.5rem-env(safe-area-inset-bottom))] md:-mx-8 md:-my-10 md:h-dvh md:grid-cols-[280px_1fr]">
      <aside
        className={`min-h-0 flex-col border-line bg-surface md:flex md:border-r ${showingChat ? "hidden" : "flex"}`}
      >
        <p className="flex items-center gap-2 px-4 pt-4 text-lg font-semibold">
          <ChatAvatar size={30} />
          Conversas
        </p>
        <ChatList onOpen={open} />
      </aside>
      <section
        className={`min-h-0 flex-col bg-surface md:flex ${showingChat ? "flex" : "hidden"}`}
        aria-label={`Conversa com ${name}`}
        data-testid="chat-page"
      >
        <header className="flex items-center gap-1 border-b border-line px-3 py-2">
          <Link
            to="/conversas"
            className="inline-flex size-9 items-center justify-center rounded-lg text-muted md:hidden"
            aria-label="Voltar às conversas"
          >
            <ArrowLeft size={18} aria-hidden />
          </Link>
          <p className="min-w-0 flex-1 truncate font-semibold">{title || "Nova conversa"}</p>
          <AutoSpeakToggle />
          <IconButton label="Nova conversa" onClick={() => open(null)}>
            <Plus size={18} aria-hidden />
          </IconButton>
        </header>
        {showingChat ? (
          <ChatView name={name} title={title} />
        ) : (
          <p className="p-6 text-sm text-muted">Escolha uma conversa ou comece uma nova.</p>
        )}
      </section>
    </div>
  );
}
