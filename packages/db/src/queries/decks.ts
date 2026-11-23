import { and, eq, isNull, sql } from "drizzle-orm";
import type { Db } from "../client";
import { cards, type DeckSettings, decks, reviewLogs } from "../schema";
import { active } from "./base";
import { getSetting, setSetting } from "./settings";

/** Agendamento padrão (Ajustes › Estudo): usado pelos baralhos novos. */
export const DEFAULT_SCHEDULE_KEY = "estudo.agendamentoPadrao";

export type Deck = typeof decks.$inferSelect;
export type { DeckSettings };

export interface DeckSummary {
  id: string;
  name: string;
  subjectId: string | null;
  total: number;
  /** Cards já vistos que vencem até `cutoff`. */
  due: number;
  /** Cards nunca estudados. */
  fresh: number;
}

/** Baralhos com a contagem de cards. `cutoff` é o fim do dia de estudo. */
export function listDecks(db: Db, cutoff: number): Promise<DeckSummary[]> {
  return db
    .select({
      id: decks.id,
      name: decks.name,
      subjectId: decks.subjectId,
      total: sql<number>`count(${cards.id})`,
      due: sql<number>`coalesce(sum(case when ${cards.state} <> 0 and ${cards.due} <= ${cutoff} then 1 else 0 end), 0)`,
      fresh: sql<number>`coalesce(sum(case when ${cards.state} = 0 then 1 else 0 end), 0)`,
    })
    .from(decks)
    .leftJoin(cards, and(eq(cards.deckId, decks.id), isNull(cards.deletedAt)))
    .where(active(decks))
    .groupBy(decks.id)
    .orderBy(decks.name);
}

export async function getDeck(db: Db, id: string): Promise<Deck | undefined> {
  return db.query.decks.findFirst({ where: and(eq(decks.id, id), active(decks)) });
}

export async function createDeck(
  db: Db,
  input: { name: string; subjectId?: string | null },
): Promise<Deck> {
  const settings = await getSetting<DeckSettings>(db, DEFAULT_SCHEDULE_KEY);
  const [row] = await db
    .insert(decks)
    .values({
      name: input.name.trim(),
      subjectId: input.subjectId ?? null,
      ...(settings?.mode ? { settings } : {}),
    })
    .returning();
  if (!row) throw new Error("Não foi possível criar o baralho.");
  return row;
}

export async function updateDeck(
  db: Db,
  id: string,
  input: { name: string; subjectId: string | null },
): Promise<void> {
  await db
    .update(decks)
    .set({ name: input.name.trim(), subjectId: input.subjectId })
    .where(eq(decks.id, id));
}

/** Exclui o baralho e seus cards. */
export async function deleteDeck(db: Db, id: string): Promise<void> {
  const now = Date.now();
  await db.batch([
    db.update(decks).set({ deletedAt: now, updatedAt: now }).where(eq(decks.id, id)),
    // O histórico de respostas dos cards do baralho deixa de contar nas estatísticas.
    db
      .update(reviewLogs)
      .set({ deletedAt: now, updatedAt: now })
      .where(
        and(
          active(reviewLogs),
          sql`${reviewLogs.cardId} in (select ${cards.id} from ${cards} where ${cards.deckId} = ${id})`,
        ),
      ),
    db
      .update(cards)
      .set({ deletedAt: now, updatedAt: now })
      .where(and(eq(cards.deckId, id), active(cards))),
  ]);
}

export async function updateDeckSettings(
  db: Db,
  id: string,
  settings: DeckSettings,
): Promise<void> {
  await db.update(decks).set({ settings }).where(eq(decks.id, id));
}

/**
 * Aplica o mesmo agendamento a todos os baralhos (os que existem e os que forem criados
 * depois). Personalizações feitas antes em cada baralho são substituídas.
 */
export async function applyScheduleToAllDecks(db: Db, settings: DeckSettings): Promise<void> {
  await setSetting(db, DEFAULT_SCHEDULE_KEY, settings);
  await db.update(decks).set({ settings, updatedAt: Date.now() }).where(active(decks));
}

/** Configuração de agendamento de cada baralho (para a sessão de estudo de vários baralhos). */
export async function deckSettingsMap(db: Db): Promise<Map<string, DeckSettings>> {
  const rows = await db.select({ id: decks.id, settings: decks.settings }).from(decks);
  return new Map(rows.map((r) => [r.id, r.settings]));
}
