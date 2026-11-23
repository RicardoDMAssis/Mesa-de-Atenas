import { getChatSession } from "@estudarella/db";
import { Maximize2, MessagesSquare, Plus, Send, Volume2, VolumeX, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import { IconButton, Input } from "../../components/ui";
import { useDatabase } from "../../data/DatabaseProvider";
import { useLiveQuery } from "../../data/useLiveQuery";
import { MascotAvatar } from "../mascot/MascotAvatar";
import { useMascot } from "../mascot/useMascot";
import { stopSpeaking, useSpeaking } from "../voice/voice";
import { ChatList } from "./ChatList";
import { ChatView } from "./ChatView";
import { useChat, useChatPrefs } from "./store";

/** Liga o estado da conversa ao banco (montado uma vez, no esqueleto do app). */
export function ChatHost() {
  const { db } = useDatabase();
  useEffect(() => useChat.getState().attach(db), [db]);
  return <ChatPanel />;
}

/** Nome e avatar do mascote na conversa (sem mascote escolhido: "Estudarella"). */
export function useChatPersona() {
  const active = useMascot();
  return { active, name: active?.persona.name ?? "Estudarella" };
}

/** Título da conversa aberta. */
export function useSessionTitle(): string {
  const sessionId = useChat((s) => s.sessionId);
  const session = useLiveQuery(
    ["chat_sessions"],
    (db) => (sessionId ? getChatSession(db, sessionId) : Promise.resolve(undefined)),
    [sessionId],
  );
  return session.data?.title ?? "";
}

/** Mascote da conversa: pensando enquanto a resposta chega, feliz enquanto fala. */
export function ChatAvatar({ size }: { size: number }) {
  const { active } = useChatPersona();
  const thinking = useChat((s) => Boolean(s.streaming));
  const speaking = useSpeaking((s) => s.id !== null);
  if (!active) return null;
  return (
    <span
      className={`relative inline-flex rounded-full ${speaking ? "ring-2 ring-accent ring-offset-2 ring-offset-surface motion-safe:animate-pulse" : ""}`}
    >
      <MascotAvatar
        definition={active.mascot.definition}
        color={active.color}
        size={size}
        mood={thinking ? "thinking" : speaking ? "happy" : "idle"}
      />
    </span>
  );
}

/** Botão "responder em voz alta" (lembrado no aparelho). */
export function AutoSpeakToggle() {
  const autoSpeak = useChatPrefs((s) => s.autoSpeak);
  return (
    <IconButton
      label={autoSpeak ? "Não ler as respostas em voz alta" : "Ler as respostas em voz alta"}
      aria-pressed={autoSpeak}
      onClick={() => {
        if (autoSpeak) void stopSpeaking();
        useChatPrefs.getState().set({ autoSpeak: !autoSpeak });
      }}
      className={autoSpeak ? "text-accent" : ""}
    >
      {autoSpeak ? <Volume2 size={18} aria-hidden /> : <VolumeX size={18} aria-hidden />}
    </IconButton>
  );
}

/** A conversa no canto da tela (folha inferior no celular). */
function ChatPanel() {
  const panel = useChat((s) => s.panel);
  const showList = useChat((s) => s.showList);
  const { name } = useChatPersona();
  const title = useSessionTitle();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const onPage = pathname.startsWith("/conversas");

  // Na tela "Conversas", a conversa já está em tamanho cheio.
  useEffect(() => {
    if (onPage) useChat.getState().set({ panel: false });
  }, [onPage]);

  if (!panel || onPage) return null;
  const close = () => {
    void stopSpeaking();
    useChat.getState().set({ panel: false, voice: false });
  };

  return (
    <section
      aria-label={`Conversa com ${name}`}
      className="fixed inset-x-0 bottom-0 z-40 flex max-h-[85dvh] min-h-[50dvh] flex-col rounded-t-2xl border border-line bg-surface shadow-2xl md:inset-x-auto md:right-6 md:bottom-6 md:h-[min(660px,82dvh)] md:max-h-none md:min-h-0 md:w-[420px] md:rounded-2xl"
      data-testid="mascot-chat"
    >
      <header className="flex items-center gap-1 border-b border-line px-3 py-2">
        <ChatAvatar size={34} />
        <div className="ml-1 min-w-0 flex-1">
          <p className="truncate font-semibold">{name}</p>
          <p className="truncate text-xs text-muted">
            {showList ? "Conversas" : title || "Nova conversa"}
          </p>
        </div>
        <IconButton
          label={showList ? "Voltar à conversa" : "Conversas"}
          aria-pressed={showList}
          onClick={() => useChat.getState().set({ showList: !showList })}
        >
          <MessagesSquare size={18} aria-hidden />
        </IconButton>
        <IconButton
          label="Nova conversa"
          onClick={() => useChat.getState().set({ sessionId: null, showList: false, error: null })}
        >
          <Plus size={18} aria-hidden />
        </IconButton>
        <AutoSpeakToggle />
        <IconButton
          label="Abrir em tela cheia"
          className="max-md:hidden"
          onClick={() => {
            const id = useChat.getState().sessionId;
            navigate(id ? `/conversas/${id}` : "/conversas");
          }}
        >
          <Maximize2 size={18} aria-hidden />
        </IconButton>
        <IconButton label="Fechar conversa" onClick={close}>
          <X size={18} aria-hidden />
        </IconButton>
      </header>
      {showList ? (
        <ChatList
          onOpen={(id) => useChat.getState().set({ sessionId: id, showList: false, error: null })}
        />
      ) : (
        <ChatView name={name} title={title} />
      )}
    </section>
  );
}

/** Campo "Pergunte ao …" (balão do mascote e widget do Início): abre a conversa já perguntando. */
export function AskBox({ onAsk }: { onAsk?: () => void }) {
  const { name } = useChatPersona();
  const [text, setText] = useState("");
  return (
    <form
      className="flex gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (!text.trim()) return useChat.getState().open();
        onAsk?.();
        useChat.getState().open({ ask: { text, name } });
        setText("");
      }}
    >
      <Input
        aria-label={`Pergunte ao ${name}`}
        placeholder={`Pergunte ao ${name}…`}
        value={text}
        onChange={(e) => setText(e.target.value)}
        className="min-h-10"
      />
      <IconButton
        label="Perguntar"
        type="submit"
        className="size-10 bg-accent text-accent-fg hover:bg-accent hover:text-accent-fg"
      >
        <Send size={16} aria-hidden />
      </IconButton>
    </form>
  );
}
