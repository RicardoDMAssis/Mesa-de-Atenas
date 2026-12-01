import { beforeEach, describe, expect, it, vi } from "vitest";
import { AiError, aiError } from "./client";
import {
  attemptOrder,
  clearResting,
  type FallbackAnswer,
  isResting,
  withFallback,
} from "./fallback";
import { AI_DEFAULTS, type AiConnection, type AiSettings, newConnection } from "./settings";

const a = newConnection("gemini", { apiKey: "1", model: "gemini-3.5-flash" });
// Mesmo provedor, outra chave: vale como outra IA da lista.
const b = newConnection("gemini", { apiKey: "2", model: "gemini-2.5-flash" });
const c = newConnection("groq", { apiKey: "3", model: "llama-3.3-70b" });

const settings = (fallback: AiSettings["fallback"], list = [a, b, c]): AiSettings => ({
  ...AI_DEFAULTS,
  fallback,
  connections: list,
});

const none = () => aiError("not_configured");

/** Falha nas IAs de `failing` com `code`; responde com o id nas outras. */
const runner = (
  failing: AiConnection[],
  code: "rate_limited" | "invalid_key" | "no_vision" = "rate_limited",
) =>
  vi.fn(async (conn: AiConnection) => {
    if (failing.includes(conn)) throw aiError(code);
    return conn.id;
  });

describe("passar para a próxima IA", () => {
  beforeEach(() => clearResting());

  it("sem falha, usa a primeira e não pergunta nada", async () => {
    const ask = vi.fn();
    const run = runner([]);
    expect(await withFallback(run, none, { settings: settings("ask"), ask })).toBe(a.id);
    expect(run).toHaveBeenCalledTimes(1);
    expect(ask).not.toHaveBeenCalled();
  });

  it("pergunta e passa para a próxima, até do mesmo provedor", async () => {
    const ask = vi.fn(async (): Promise<FallbackAnswer> => "next");
    const run = runner([a]);
    expect(await withFallback(run, none, { settings: settings("ask"), ask })).toBe(b.id);
    expect(ask).toHaveBeenCalledWith(
      expect.objectContaining({ failed: a, next: b, reason: expect.stringMatching(/Limite/) }),
      undefined,
    );
    // A que falhou descansa: o próximo pedido começa pela segunda, sem perguntar.
    expect(isResting(a)).toBe(true);
    const again = runner([]);
    expect(await withFallback(again, none, { settings: settings("ask"), ask })).toBe(b.id);
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it("cancelar a pergunta devolve o erro da IA que falhou", async () => {
    const run = runner([a]);
    await expect(
      withFallback(run, none, { settings: settings("ask"), ask: async () => "cancel" }),
    ).rejects.toMatchObject({ code: "rate_limited" });
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("sozinho: passa sem perguntar; todas falhando, devolve o último erro", async () => {
    const ask = vi.fn();
    expect(await withFallback(runner([a, b]), none, { settings: settings("auto"), ask })).toBe(
      c.id,
    );
    expect(ask).not.toHaveBeenCalled();
    clearResting();
    await expect(
      withFallback(runner([a, b, c], "invalid_key"), none, { settings: settings("auto") }),
    ).rejects.toMatchObject({ code: "invalid_key" });
  });

  it("desligado: só a primeira", async () => {
    const run = runner([a]);
    await expect(withFallback(run, none, { settings: settings("off") })).rejects.toBeInstanceOf(
      AiError,
    );
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("erro que outra IA não resolve (cancelado, bug) não passa adiante", async () => {
    const run = vi.fn(async () => {
      throw aiError("aborted");
    });
    await expect(withFallback(run, none, { settings: settings("auto") })).rejects.toMatchObject({
      code: "aborted",
    });
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("não recomeça se a resposta já começou a aparecer", async () => {
    const run = runner([a]);
    await expect(
      withFallback(run, none, { settings: settings("auto"), canRetry: () => false }),
    ).rejects.toMatchObject({ code: "rate_limited" });
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("'não lê imagens' passa adiante, mas não põe a IA de lado", async () => {
    expect(await withFallback(runner([a], "no_vision"), none, { settings: settings("auto") })).toBe(
      b.id,
    );
    expect(isResting(a)).toBe(false);
  });

  it("desligadas, incompletas e filtradas ficam de fora; sem nenhuma, avisa", async () => {
    const off = { ...a, enabled: false };
    const empty = newConnection("groq");
    expect(
      await withFallback(runner([]), none, { settings: settings("auto", [off, empty, c]) }),
    ).toBe(c.id);
    await expect(
      withFallback(runner([]), none, {
        settings: settings("auto", [off, empty]),
      }),
    ).rejects.toMatchObject({ code: "not_configured" });
    expect(
      await withFallback(runner([]), none, {
        settings: settings("auto"),
        filter: (x) => x.provider === "groq",
      }),
    ).toBe(c.id);
  });

  it("ordem: as que descansam vão para o fim", () => {
    const now = Date.now();
    expect(attemptOrder([a, b, c], now).map((x) => x.id)).toEqual([a.id, b.id, c.id]);
  });
});
