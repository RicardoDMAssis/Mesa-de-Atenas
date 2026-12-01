import { create } from "zustand";
import { persist } from "zustand/middleware";

/*
 * Quanto a IA gasta: tokens de entrada (e quantos saíram do cache do provedor), de saída,
 * pedidos e falhas, por dia, por IA da lista e por função. Os números vêm do campo `usage` que
 * os provedores devolvem; nada é estimado. Fica só neste aparelho e guarda os últimos 30 dias.
 */

export interface TokenUsage {
  input: number;
  /** Parte da entrada que o provedor reaproveitou do cache (mais barata ou de graça). */
  cached: number;
  output: number;
}

export interface UsageEntry extends TokenUsage {
  day: string;
  connectionId: string;
  /** Nome da IA na hora do uso ("Gemini · gemini-3.5-flash"). */
  label: string;
  feature: string;
  requests: number;
  failures: number;
  /** Pedidos em que o provedor não informou os tokens. */
  unknown: number;
}

export const KEEP_DAYS = 30;

/** Data local (AAAA-MM-DD). */
export function dayOf(time = Date.now()): string {
  const d = new Date(time);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

const daysAgo = (n: number, now = Date.now()) => dayOf(now - n * 86_400_000);

interface UsageState {
  entries: Record<string, UsageEntry>;
  record: (
    info: { connectionId: string; label: string; feature: string },
    result: { usage: TokenUsage | null } | { failed: true },
    now?: number,
  ) => void;
  clear: () => void;
}

export const useAiUsage = create<UsageState>()(
  persist(
    (set) => ({
      entries: {},
      record: (info, result, now = Date.now()) =>
        set((s) => {
          const day = dayOf(now);
          const key = `${day}|${info.connectionId}|${info.feature}`;
          const old: UsageEntry = s.entries[key] ?? {
            day,
            ...info,
            requests: 0,
            failures: 0,
            unknown: 0,
            input: 0,
            cached: 0,
            output: 0,
          };
          const entry: UsageEntry = { ...old, label: info.label };
          if ("failed" in result) entry.failures++;
          else {
            entry.requests++;
            if (result.usage) {
              entry.input += result.usage.input;
              entry.cached += result.usage.cached;
              entry.output += result.usage.output;
            } else entry.unknown++;
          }
          const oldest = daysAgo(KEEP_DAYS - 1, now);
          const entries: Record<string, UsageEntry> = {};
          for (const [k, e] of Object.entries(s.entries)) if (e.day >= oldest) entries[k] = e;
          entries[key] = entry;
          return { entries };
        }),
      clear: () => set({ entries: {} }),
    }),
    { name: "estudarella:ia-uso", partialize: ({ entries }) => ({ entries }) },
  ),
);

/** Lê o `usage` da resposta no formato da OpenAI (e do Groq, que o põe em `x_groq`). */
export function usageOf(data: unknown): TokenUsage | null {
  const d = data as {
    usage?: RawUsage | null;
    x_groq?: { usage?: RawUsage | null };
  } | null;
  const u = d?.usage ?? d?.x_groq?.usage;
  if (!u || typeof u.prompt_tokens !== "number") return null;
  return {
    input: u.prompt_tokens,
    cached: u.prompt_tokens_details?.cached_tokens ?? u.prompt_cache_hit_tokens ?? 0,
    output: u.completion_tokens ?? 0,
  };
}

interface RawUsage {
  prompt_tokens?: number;
  completion_tokens?: number;
  prompt_tokens_details?: { cached_tokens?: number } | null;
  /** DeepSeek e alguns compatíveis. */
  prompt_cache_hit_tokens?: number;
}

export interface UsageTotal extends TokenUsage {
  key: string;
  label: string;
  requests: number;
  failures: number;
  unknown: number;
}

/** Soma o uso dos últimos `days` dias (1 = hoje), agrupado por IA ou por função. */
export function summarize(
  entries: Record<string, UsageEntry>,
  days: number,
  by: "connection" | "feature",
  now = Date.now(),
): UsageTotal[] {
  const from = daysAgo(days - 1, now);
  const groups = new Map<string, UsageTotal>();
  const labelDay = new Map<string, string>();
  for (const e of Object.values(entries)) {
    if (e.day < from) continue;
    const key = by === "connection" ? e.connectionId : e.feature;
    const label = by === "connection" ? e.label : e.feature;
    const g = groups.get(key) ?? {
      key,
      label,
      requests: 0,
      failures: 0,
      unknown: 0,
      input: 0,
      cached: 0,
      output: 0,
    };
    // Nome mais recente da IA (o modelo pode ter mudado).
    if (e.day >= (labelDay.get(key) ?? "")) {
      g.label = label;
      labelDay.set(key, e.day);
    }
    g.requests += e.requests;
    g.failures += e.failures;
    g.unknown += e.unknown;
    g.input += e.input;
    g.cached += e.cached;
    g.output += e.output;
    groups.set(key, g);
  }
  return [...groups.values()].sort((a, b) => b.input + b.output - (a.input + a.output));
}
