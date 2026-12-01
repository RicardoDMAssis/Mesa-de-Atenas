import { beforeEach, describe, expect, it } from "vitest";
import { parseSse } from "./client";
import { dayOf, KEEP_DAYS, summarize, usageOf, useAiUsage } from "./usage";

const DAY = 86_400_000;
const now = new Date(2026, 11, 1, 12).getTime();
const gemini = { connectionId: "a", label: "Gemini · gemini-3.5-flash", feature: "Gerar cards" };

describe("registro de uso da IA", () => {
  beforeEach(() => useAiUsage.getState().clear());

  it("lê os tokens no formato da OpenAI, do Groq e com cache", () => {
    expect(
      usageOf({
        usage: {
          prompt_tokens: 100,
          completion_tokens: 20,
          prompt_tokens_details: { cached_tokens: 80 },
        },
      }),
    ).toEqual({ input: 100, cached: 80, output: 20 });
    expect(usageOf({ x_groq: { usage: { prompt_tokens: 5, completion_tokens: 1 } } })).toEqual({
      input: 5,
      cached: 0,
      output: 1,
    });
    expect(usageOf({ choices: [] })).toBeNull();
  });

  it("no fluxo, os tokens vêm no último pedaço", () => {
    const sse =
      'data: {"choices":[{"delta":{"content":"Oi"}}]}\n\n' +
      'data: {"choices":[],"usage":{"prompt_tokens":7,"completion_tokens":2}}\n\ndata: [DONE]\n\n';
    const parsed = parseSse(sse);
    expect(parsed.deltas).toEqual(["Oi"]);
    expect(parsed.usage).toEqual({ input: 7, cached: 0, output: 2 });
    expect(parsed.done).toBe(true);
  });

  it("soma por dia, IA e função; conta falhas e pedidos sem tokens; guarda 30 dias", () => {
    const { record } = useAiUsage.getState();
    record(gemini, { usage: { input: 1000, cached: 600, output: 200 } }, now);
    record(gemini, { usage: { input: 500, cached: 0, output: 100 } }, now);
    record(gemini, { usage: null }, now);
    record(gemini, { failed: true }, now);
    record(
      { ...gemini, feature: "Conversa" },
      { usage: { input: 10, cached: 0, output: 5 } },
      now - 3 * DAY,
    );
    record(
      { connectionId: "b", label: "Groq · llama", feature: "Conversa" },
      { usage: { input: 1, cached: 0, output: 1 } },
      now,
    );

    const entries = useAiUsage.getState().entries;
    const [today] = summarize(entries, 1, "connection", now);
    expect(today).toMatchObject({
      key: "a",
      requests: 3,
      failures: 1,
      unknown: 1,
      input: 1500,
      cached: 600,
      output: 300,
    });
    expect(summarize(entries, 7, "feature", now).map((r) => [r.label, r.requests])).toEqual([
      ["Gerar cards", 3],
      ["Conversa", 2],
    ]);

    // Um uso 31 dias depois apaga o que ficou para trás.
    record(gemini, { usage: null }, now + KEEP_DAYS * DAY);
    expect(Object.values(useAiUsage.getState().entries).map((e) => e.day)).toEqual([
      dayOf(now + KEEP_DAYS * DAY),
    ]);
  });
});
