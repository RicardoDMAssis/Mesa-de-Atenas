import { type ChatMessage, type ChatNote, listChatMessages } from "@estudarella/db";
import {
  AudioLines,
  Copy,
  FilePenLine,
  FilePlus,
  Layers,
  Mic,
  RotateCcw,
  Send,
  Square,
  Volume2,
  VolumeX,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import { useToast } from "../../components/Toast";
import { Button, ConfirmDialog, IconButton, Textarea } from "../../components/ui";
import { useLiveQuery } from "../../data/useLiveQuery";
import { useActiveNote, usePluginRequest } from "../../plugin-host/stores";
import { useGenerateCards } from "../ai/GenerateCards";
import { Markdown, noteTextOf, plainOf } from "../ai/markdown";
import { aiReady, useAiSettings } from "../ai/settings";
import { aiTextToDoc, docToAiText, stripMarkers } from "../notes/aiText";
import {
  canListen,
  canSpeak,
  type Listening,
  listen,
  speak,
  stopSpeaking,
  useSpeaking,
  VoiceError,
} from "../voice/voice";
import { useChat } from "./store";
import { VoiceChat } from "./VoiceChat";

const SUGGESTIONS = [
  "Me explica a diferença entre mitose e meiose",
  "Faça uma nota com um resumo da Revolução Francesa",
  "Como estudar melhor para uma prova em 1 semana?",
];

/** A conversa aberta: mensagens, resposta chegando, ações e o campo de escrever/falar. */
export function ChatView({ name, title }: { name: string; title: string }) {
  const sessionId = useChat((s) => s.sessionId);
  const current = useChat((s) => (s.streaming?.sessionId === s.sessionId ? s.streaming : null));
  const error = useChat((s) => s.error);
  const voice = useChat((s) => s.voice);
  const ready = useAiSettings((s) => aiReady(s));
  const messages = useLiveQuery(
    ["chat_messages"],
    (db) => (sessionId ? listChatMessages(db, sessionId) : Promise.resolve([] as ChatMessage[])),
    [sessionId],
  );
  const list = useRef<HTMLDivElement>(null);
  const items = messages.data ?? [];
  // A resposta já guardada aparece na lista: o rascunho que chegava some (sem duplicar).
  const streaming =
    current && !(current.savedId && items.some((m) => m.id === current.savedId)) ? current : null;
  const generate = useGenerateCards();

  // biome-ignore lint/correctness/useExhaustiveDependencies: rola quando chega texto novo
  useEffect(() => {
    list.current?.scrollTo({ top: list.current.scrollHeight });
  }, [items.length, streaming?.text, error]);

  if (!ready) {
    return (
      <div className="grid flex-1 content-start gap-2 p-4 text-sm">
        <p>Para conversar comigo, conecte uma IA em Ajustes. Vários serviços têm camada grátis.</p>
        <Link
          to="/ajustes"
          onClick={() => useChat.getState().set({ panel: false })}
          className="font-medium text-accent"
        >
          Abrir Ajustes › Inteligência artificial
        </Link>
      </div>
    );
  }

  if (voice) return <VoiceChat name={name} />;

  const lastAssistant = [...items].reverse().find((m) => m.role === "assistant");

  return (
    <>
      {generate.dialog}
      <div
        ref={list}
        className="flex-1 space-y-3 overflow-y-auto px-3 py-3"
        aria-live="polite"
        data-testid="chat-messages"
      >
        {items.length === 0 && !streaming && (
          <div className="grid gap-2 text-sm">
            <p>
              Oi! Sou {name}. Pode me perguntar qualquer dúvida, ou pedir que eu escreva uma nota.
            </p>
            {SUGGESTIONS.map((s) => (
              <button
                key={s}
                type="button"
                className="rounded-lg border border-line px-3 py-2 text-left text-muted hover:text-fg"
                onClick={() => void useChat.getState().send(s, name)}
              >
                {s}
              </button>
            ))}
          </div>
        )}
        {items.map((m) =>
          m.role === "user" ? (
            <div key={m.id} className="flex justify-end">
              <p className="max-w-[85%] rounded-2xl bg-accent px-3 py-2 text-sm whitespace-pre-wrap text-accent-fg">
                {m.text}
              </p>
            </div>
          ) : (
            <Answer
              key={m.id}
              message={m}
              name={name}
              last={m.id === lastAssistant?.id && !streaming}
              onCards={() =>
                void generate.start({ title: title || "Conversa", text: plainOf(m.text) })
              }
            />
          ),
        )}
        {streaming && (
          <div
            className="max-w-[92%] rounded-2xl bg-bg px-3 py-2 text-sm"
            data-testid="chat-streaming"
          >
            {streaming.text ? (
              <Markdown text={streaming.text} />
            ) : (
              <p className="text-muted">{name} está pensando…</p>
            )}
            {streaming.note && (
              <p className="mt-2 text-xs text-muted">
                {streaming.note.noteId ? "Alterando a nota…" : "Escrevendo a nota…"}
              </p>
            )}
          </div>
        )}
        {error && (
          <p role="alert" className="rounded-xl border border-line px-3 py-2 text-sm text-danger">
            {error}
          </p>
        )}
      </div>
      <Composer name={name} />
    </>
  );
}

function Answer({
  message,
  name,
  last,
  onCards,
}: {
  message: ChatMessage;
  name: string;
  last: boolean;
  onCards: () => void;
}) {
  const speaking = useSpeaking((s) => s.id === message.id);
  const action = "size-8 text-muted hover:text-fg";
  return (
    <div className="max-w-[92%]" data-testid="chat-answer">
      <div className="rounded-2xl bg-bg px-3 py-2 text-sm">
        <Markdown text={message.text} />
        {message.note && <NoteProposal note={message.note} name={name} />}
      </div>
      <div className="mt-0.5 flex flex-wrap items-center gap-0.5">
        <IconButton
          label="Copiar"
          className={action}
          onClick={async () => {
            await navigator.clipboard.writeText(plainOf(message.text)).catch(() => {});
            useToast.getState().show("Copiado.");
          }}
        >
          <Copy size={15} aria-hidden />
        </IconButton>
        {canSpeak() && (
          <IconButton
            label={speaking ? "Parar de ler" : "Ouvir"}
            className={action}
            onClick={() => (speaking ? void stopSpeaking() : void speak(message.id, message.text))}
          >
            {speaking ? <VolumeX size={15} aria-hidden /> : <Volume2 size={15} aria-hidden />}
          </IconButton>
        )}
        <IconButton
          label="Salvar como nota"
          className={action}
          onClick={() =>
            void usePluginRequest.getState().ask({
              kind: "note",
              pluginId: "mascote",
              pluginName: name,
              title: "",
              text: noteTextOf(message.text),
            })
          }
        >
          <FilePlus size={15} aria-hidden />
        </IconButton>
        <IconButton label="Gerar cards desta resposta" className={action} onClick={onCards}>
          <Layers size={15} aria-hidden />
        </IconButton>
        {last && (
          <IconButton
            label="Refazer a resposta"
            className={action}
            onClick={() => void useChat.getState().regenerate(name)}
          >
            <RotateCcw size={15} aria-hidden />
          </IconButton>
        )}
      </div>
    </div>
  );
}

/**
 * Nota proposta pelo mascote: uma nova (criar) ou uma nova versão da nota que estava aberta
 * (aplicar no editor — desfaz com Ctrl+Z — ou criar como outra nota).
 */
function NoteProposal({ note, name }: { note: ChatNote; name: string }) {
  const navigate = useNavigate();
  const activeId = useActiveNote((s) => s.note?.id);
  const editor = useActiveNote((s) => s.editor);
  const [confirm, setConfirm] = useState<{ removed: number } | null>(null);
  const onTarget = Boolean(note.noteId && activeId === note.noteId && editor);

  const createNew = () =>
    void usePluginRequest.getState().ask({
      kind: "note",
      pluginId: "mascote",
      pluginName: name,
      title: note.title,
      text: stripMarkers(note.text),
    });

  const apply = (force: boolean) => {
    if (!editor || editor.isDestroyed) return;
    // Os marcadores ⟦n⟧ apontam para imagens/embeds/links da nota como está agora.
    const { items } = docToAiText(editor.getJSON());
    const { doc, removed } = aiTextToDoc(note.text, items);
    if (removed > 0 && !force) {
      setConfirm({ removed });
      return;
    }
    editor
      .chain()
      .setContent(doc as never)
      .run();
    useToast.getState().show("Nota alterada. Para desfazer, use Ctrl+Z no editor.");
  };

  return (
    <div className="mt-2 rounded-lg border border-line bg-surface p-2" data-testid="note-proposal">
      {note.noteId && <p className="text-xs text-muted">Alteração da nota aberta</p>}
      <p className="font-medium">{note.title || "Nota sem título"}</p>
      <p className="line-clamp-3 text-xs text-muted">{plainOf(stripMarkers(note.text))}</p>
      <div className="mt-2 flex flex-wrap gap-2">
        {note.noteId &&
          (onTarget ? (
            <Button size="sm" variant="primary" onClick={() => apply(false)}>
              <FilePenLine size={16} aria-hidden />
              Aplicar na nota
            </Button>
          ) : (
            <Button size="sm" variant="primary" onClick={() => navigate(`/notas/${note.noteId}`)}>
              <FilePenLine size={16} aria-hidden />
              Abrir a nota para aplicar
            </Button>
          ))}
        <Button size="sm" variant={note.noteId ? "secondary" : "primary"} onClick={createNew}>
          <FilePlus size={16} aria-hidden />
          {note.noteId ? "Criar como nova nota" : "Criar nota"}
        </Button>
      </div>
      <ConfirmDialog
        open={Boolean(confirm)}
        onClose={() => setConfirm(null)}
        title="Aplicar a alteração?"
        message={`A nova versão deixa de fora ${confirm?.removed === 1 ? "1 item" : `${confirm?.removed} itens`} da nota (imagem, embed ou link). Dá para desfazer com Ctrl+Z no editor.`}
        confirmLabel="Aplicar mesmo assim"
        onConfirm={() => {
          setConfirm(null);
          apply(true);
        }}
      />
    </div>
  );
}

/** Campo de escrever, microfone e enviar/parar. */
function Composer({ name }: { name: string }) {
  const streaming = useChat((s) => Boolean(s.streaming));
  const includeNote = useChat((s) => s.includeNote);
  const note = useActiveNote((s) => s.note);
  const [draft, setDraft] = useState("");
  const [mic, setMic] = useState(false);
  const [listening, setListening] = useState<Listening | null>(null);
  const [voiceError, setVoiceError] = useState<string | null>(null);

  useEffect(() => {
    void canListen().then(setMic);
  }, []);
  useEffect(() => () => listening?.cancel(), [listening]);

  const send = (text: string, spoken = false) => {
    if (!text.trim()) return;
    setDraft("");
    void useChat.getState().send(text, name, { spoken });
  };

  const toggleMic = async () => {
    setVoiceError(null);
    if (listening) {
      const text = await listening.stop();
      setListening(null);
      send(text, true);
      return;
    }
    try {
      await stopSpeaking();
      const session = await listen((partial) => setDraft(partial));
      setListening(session);
      // Terminou sozinho (a pessoa parou de falar): envia.
      void session.done
        .then((text) => {
          setListening((current) => {
            if (current === session) send(text, true);
            return current === session ? null : current;
          });
        })
        .catch((e) => {
          setListening(null);
          setVoiceError(e instanceof VoiceError ? e.message : "Não deu para ouvir.");
        });
    } catch (e) {
      setVoiceError(e instanceof VoiceError ? e.message : "Não deu para usar o microfone.");
    }
  };

  return (
    <form
      className="grid gap-2 border-t border-line p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]"
      onSubmit={(e) => {
        e.preventDefault();
        send(draft);
      }}
    >
      {note && (
        <label className="flex items-center gap-2 text-xs text-muted">
          <input
            type="checkbox"
            checked={includeNote}
            onChange={(e) => useChat.getState().set({ includeNote: e.target.checked })}
          />
          Incluir a nota aberta ({note.title || "Sem título"})
        </label>
      )}
      {voiceError && (
        <p role="alert" className="text-xs text-danger">
          {voiceError}
        </p>
      )}
      <div className="flex items-end gap-2">
        <Textarea
          aria-label={`Mensagem para ${name}`}
          rows={1}
          value={draft}
          placeholder={listening ? "Ouvindo…" : "Pergunte ou peça uma nota…"}
          className="max-h-32 resize-none"
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              send(draft);
            }
          }}
        />
        {mic && canSpeak() && !streaming && !listening && !draft.trim() && (
          <IconButton
            label="Conversar por voz"
            onClick={() => {
              void stopSpeaking();
              useChat.getState().set({ voice: true, error: null });
            }}
            className="size-11 border border-line"
          >
            <AudioLines size={18} aria-hidden />
          </IconButton>
        )}
        {mic && !streaming && (
          <IconButton
            label={listening ? "Parar de ouvir e enviar" : "Falar"}
            aria-pressed={Boolean(listening)}
            onClick={() => void toggleMic()}
            className={`size-11 border border-line ${listening ? "animate-pulse bg-danger text-surface hover:bg-danger hover:text-surface" : ""}`}
          >
            <Mic size={18} aria-hidden />
          </IconButton>
        )}
        {streaming ? (
          <IconButton
            label="Parar a resposta"
            onClick={() => useChat.getState().stop()}
            className="size-11 bg-fg text-surface hover:bg-fg hover:text-surface"
          >
            <Square size={16} aria-hidden />
          </IconButton>
        ) : (
          <IconButton
            label="Enviar"
            type="submit"
            disabled={!draft.trim()}
            className="size-11 bg-accent text-accent-fg hover:bg-accent hover:text-accent-fg"
          >
            <Send size={18} aria-hidden />
          </IconButton>
        )}
      </div>
    </form>
  );
}
