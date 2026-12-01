import {
  addChatMessage,
  type ChatNote,
  createChatSession,
  type Db,
  deleteChatMessages,
  listChatMessages,
  newId,
} from "@estudarella/db";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { useActiveNote } from "../../plugin-host/stores";
import { AiError } from "../ai/client";
import { ensureAiConsent } from "../ai/consent";
import { mascotReply, noteReminder, type splitNote } from "../ai/tasks";
import { docToAiText } from "../notes/aiText";
import { speak, stopSpeaking } from "../voice/voice";

/*
 * Conversas com o mascote (como as sessões do ChatGPT/Gemini), guardadas no banco. O mesmo
 * estado serve ao painel do canto, ao widget do Início e à tela "Conversas".
 */

/** Preferências do aparelho para a conversa. */
export const useChatPrefs = create<{
  autoSpeak: boolean;
  set: (v: { autoSpeak: boolean }) => void;
}>()(
  persist((set) => ({ autoSpeak: false, set: (v) => set(v) }), { name: "estudarella:conversa" }),
);

interface Streaming {
  sessionId: string;
  text: string;
  note: ChatNote | null;
  /** Id com que a resposta pronta vai ser guardada (a tela troca o rascunho por ela). */
  savedId?: string;
}

interface ChatState {
  db: Db | null;
  /** Painel flutuante aberto (no canto). */
  panel: boolean;
  /** No painel: mostrando a lista de conversas em vez da conversa. */
  showList: boolean;
  /** Conversa aberta (`null`: uma nova, criada na primeira mensagem). */
  sessionId: string | null;
  includeNote: boolean;
  /** Conversa por voz aberta (ouve, responde falando e volta a ouvir). */
  voice: boolean;
  streaming: Streaming | null;
  error: string | null;
  controller: AbortController | null;
  attach: (db: Db) => void;
  set: (
    v: Partial<
      Pick<ChatState, "panel" | "showList" | "sessionId" | "includeNote" | "voice" | "error">
    >,
  ) => void;
  /** Abre o painel (numa conversa, numa nova, ou já perguntando algo). */
  open: (options?: {
    sessionId?: string | null;
    newChat?: boolean;
    includeNote?: boolean;
    ask?: { text: string; name: string };
  }) => void;
  /**
   * Envia e espera a resposta (devolvida já guardada; `null` se não houve). `silent`: não lê em
   * voz alta (a conversa por voz cuida da fala).
   */
  send: (
    text: string,
    name: string,
    options?: { spoken?: boolean; silent?: boolean },
  ) => Promise<{ id: string; text: string } | null>;
  regenerate: (name: string) => Promise<void>;
  stop: () => void;
}

export const useChat = create<ChatState>((set, get) => {
  /** Pede a resposta para a conversa e guarda. */
  const reply = async (
    sessionId: string,
    name: string,
    spoken: boolean,
    silent = false,
  ): Promise<{ id: string; text: string } | null> => {
    const db = get().db;
    if (!db) return null;
    const history = (await listChatMessages(db, sessionId)).map((m) => ({
      role: m.role,
      text: m.note ? `${m.text}\n\n${noteReminder(m.note)}` : m.text,
    }));
    const { note, editor } = useActiveNote.getState();
    const withNote = get().includeNote && note && editor;
    const noteId = withNote ? note.id : null;
    /** Pedido de edição vira uma proposta ligada à nota que estava aberta. */
    const target = (n: ReturnType<typeof splitNote>["note"]): ChatNote | null =>
      n ? { title: n.title, text: n.text, ...(n.edit && noteId ? { noteId } : {}) } : null;
    const controller = new AbortController();
    set({ controller, error: null, streaming: { sessionId, text: "", note: null } });
    let partial: Streaming = { sessionId, text: "", note: null };
    try {
      const answer = await mascotReply(
        name,
        history,
        {
          note: withNote ? { title: note.title, text: docToAiText(editor.getJSON()).text } : null,
          noteOpen: Boolean(note && editor),
        },
        {
          signal: controller.signal,
          onText: (p) => {
            partial = { sessionId, text: p.text, note: target(p.note) };
            set({ streaming: partial });
          },
        },
      );
      const id = newId();
      const proposed = target(answer.note);
      set({ streaming: { sessionId, text: answer.text, note: proposed, savedId: id } });
      await addChatMessage(db, {
        id,
        sessionId,
        role: "assistant",
        text: answer.text,
        note: proposed,
      });
      set({ streaming: null, controller: null });
      if (!silent && (spoken || useChatPrefs.getState().autoSpeak)) void speak(id, answer.text);
      return { id, text: answer.text };
    } catch (e) {
      set({ streaming: null, controller: null });
      if (e instanceof AiError && e.code === "aborted") {
        // Parou no meio: guarda o que já tinha chegado.
        if (partial.text.trim()) {
          await addChatMessage(db, {
            sessionId,
            role: "assistant",
            text: `${partial.text.trim()}\n\n*(resposta interrompida)*`,
            note: null,
          });
        }
        return null;
      }
      set({ error: e instanceof Error ? e.message : "Não foi possível responder." });
      return null;
    }
  };

  return {
    db: null,
    panel: false,
    showList: false,
    sessionId: null,
    includeNote: false,
    voice: false,
    streaming: null,
    error: null,
    controller: null,
    attach: (db) => set({ db }),
    set: (v) => set(v),

    open: (options = {}) => {
      set({
        panel: true,
        showList: false,
        voice: false,
        error: null,
        ...(options.newChat || options.ask ? { sessionId: null } : {}),
        ...(options.sessionId !== undefined ? { sessionId: options.sessionId } : {}),
        ...(options.includeNote !== undefined ? { includeNote: options.includeNote } : {}),
      });
      if (options.ask) void get().send(options.ask.text, options.ask.name);
    },

    send: async (text, name, options = {}) => {
      const question = text.trim();
      const db = get().db;
      if (!question || !db || get().streaming) return null;
      try {
        await ensureAiConsent(
          "mascote",
          `Conversar com ${name}`,
          "as suas mensagens desta conversa (e o texto da nota aberta, só quando você marcar “Incluir a nota aberta”; é assim que o mascote pode propor mudanças nela)",
        );
      } catch (e) {
        if (!(e instanceof AiError && e.code === "aborted")) set({ error: (e as Error).message });
        return null;
      }
      void stopSpeaking();
      const sessionId = get().sessionId ?? (await createChatSession(db));
      set({ sessionId });
      await addChatMessage(db, { sessionId, role: "user", text: question });
      return reply(sessionId, name, Boolean(options.spoken), Boolean(options.silent));
    },

    regenerate: async (name) => {
      const { db, sessionId, streaming } = get();
      if (!db || !sessionId || streaming) return;
      const messages = await listChatMessages(db, sessionId);
      const last = messages.at(-1);
      if (last?.role === "assistant") await deleteChatMessages(db, [last.id]);
      await reply(sessionId, name, false);
    },

    stop: () => get().controller?.abort(),
  };
});
