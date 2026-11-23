import { and, asc, desc, eq, inArray, like, or, sql } from "drizzle-orm";
import type { Db } from "../client";
import { chatMessages, chatSessions } from "../schema";
import { active } from "./base";

/*
 * Conversas com o mascote (IA), como as sessões do ChatGPT/Gemini: cada conversa tem título,
 * mensagens e a data da última mensagem. Exclusão lógica, como o resto (entra no backup).
 */

export type ChatSession = typeof chatSessions.$inferSelect;
export type ChatMessage = typeof chatMessages.$inferSelect;
/**
 * Nota sugerida pelo mascote. Com `noteId`, é uma nova versão da nota que estava aberta (o
 * texto pode trazer marcadores ⟦n⟧ para imagens, embeds e links que continuam na nota).
 */
export type ChatNote = { title: string; text: string; noteId?: string };

/** Título a partir da primeira pergunta: a primeira linha, cortada numa palavra. */
export function chatTitleFrom(text: string, max = 60): string {
  const line = text.trim().split("\n")[0]?.replace(/\s+/g, " ").trim() ?? "";
  if (line.length <= max) return line;
  const cut = line.slice(0, max);
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.5 ? cut.slice(0, space) : cut).replace(/[\s,.;:!?-]+$/, "")}…`;
}

export async function createChatSession(db: Db, title = ""): Promise<string> {
  const [row] = await db
    .insert(chatSessions)
    .values({ title: title.trim(), lastMessageAt: Date.now() })
    .returning({ id: chatSessions.id });
  if (!row) throw new Error("Não foi possível criar a conversa.");
  return row.id;
}

/** Conversas, da mais recente para a mais antiga (com busca no título e nas mensagens). */
export async function listChatSessions(
  db: Db,
  options: { query?: string; limit?: number } = {},
): Promise<ChatSession[]> {
  const q = options.query?.trim();
  const match = q
    ? or(
        like(chatSessions.title, `%${q}%`),
        sql`exists (select 1 from ${chatMessages} m where m.session_id = ${chatSessions.id} and m.deleted_at is null and m.text like ${`%${q}%`})`,
      )
    : undefined;
  return db
    .select()
    .from(chatSessions)
    .where(and(active(chatSessions), match))
    .orderBy(desc(chatSessions.lastMessageAt))
    .limit(options.limit ?? 200);
}

export async function getChatSession(db: Db, id: string): Promise<ChatSession | undefined> {
  const [row] = await db
    .select()
    .from(chatSessions)
    .where(and(eq(chatSessions.id, id), active(chatSessions)));
  return row;
}

export async function listChatMessages(db: Db, sessionId: string): Promise<ChatMessage[]> {
  return db
    .select()
    .from(chatMessages)
    .where(and(eq(chatMessages.sessionId, sessionId), active(chatMessages)))
    .orderBy(asc(chatMessages.createdAt), asc(chatMessages.id));
}

/**
 * Acrescenta uma mensagem e atualiza a conversa (data; título pela primeira pergunta, se a
 * conversa ainda não tiver título).
 */
export async function addChatMessage(
  db: Db,
  input: {
    /** Id escolhido antes (a tela já sabe qual mensagem vai aparecer). */
    id?: string;
    sessionId: string;
    role: "user" | "assistant";
    text: string;
    note?: ChatNote | null;
  },
): Promise<string> {
  const now = Date.now();
  const [row] = await db
    .insert(chatMessages)
    .values({
      ...(input.id ? { id: input.id } : {}),
      sessionId: input.sessionId,
      role: input.role,
      text: input.text,
      note: input.note ?? null,
      createdAt: now,
    })
    .returning({ id: chatMessages.id });
  if (!row) throw new Error("Não foi possível guardar a mensagem.");
  const session = await getChatSession(db, input.sessionId);
  await db
    .update(chatSessions)
    .set({
      lastMessageAt: now,
      ...(session && !session.title && input.role === "user"
        ? { title: chatTitleFrom(input.text) }
        : {}),
    })
    .where(eq(chatSessions.id, input.sessionId));
  return row.id;
}

export async function renameChatSession(db: Db, id: string, title: string): Promise<void> {
  await db
    .update(chatSessions)
    .set({ title: title.trim().slice(0, 120) })
    .where(eq(chatSessions.id, id));
}

/** Apaga mensagens (ex.: a resposta que vai ser refeita). */
export async function deleteChatMessages(db: Db, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const now = Date.now();
  await db
    .update(chatMessages)
    .set({ deletedAt: now, updatedAt: now })
    .where(inArray(chatMessages.id, ids));
}

/** Apaga conversas inteiras (com as mensagens). Sem `ids`: todas. */
export async function deleteChatSessions(db: Db, ids?: string[]): Promise<void> {
  const now = Date.now();
  const sessions = ids
    ? and(inArray(chatSessions.id, ids), active(chatSessions))
    : active(chatSessions);
  const messages = ids
    ? and(inArray(chatMessages.sessionId, ids), active(chatMessages))
    : active(chatMessages);
  await db.batch([
    db.update(chatMessages).set({ deletedAt: now, updatedAt: now }).where(messages),
    db.update(chatSessions).set({ deletedAt: now, updatedAt: now }).where(sessions),
  ]);
}
