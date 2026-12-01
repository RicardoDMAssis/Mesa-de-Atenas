import { describe, expect, it } from "vitest";
import { buildBody, errorFor, parseJson, textOf } from "./client";
import { pickModel, providerById } from "./providers";
import { AI_DEFAULTS, aiReady, migrateAiSettings, newConnection } from "./settings";

describe("pickModel", () => {
  it("Gemini: o flash estável mais novo, sem lite, preview, tts ou embedding", () => {
    const ids = [
      "gemini-2.5-flash",
      "gemini-3.5-flash",
      "gemini-3.5-flash-lite",
      "gemini-3.8-flash-preview",
      "gemini-3.5-flash-preview-tts",
      "gemini-3.5-pro",
      "text-embedding-004",
    ];
    expect(pickModel(ids, providerById("gemini").prefer)).toBe("gemini-3.5-flash");
  });

  it("sem estável, usa o preview; para imagens no Groq, o modelo que lê imagem", () => {
    expect(pickModel(["gemini-9-flash-preview"], providerById("gemini").prefer)).toBe(
      "gemini-9-flash-preview",
    );
    const groq = [
      "llama-3.3-70b-versatile",
      "meta-llama/llama-4-scout-17b-16e-instruct",
      "whisper-large-v3",
      "meta-llama/llama-guard-4-12b",
    ];
    expect(pickModel(groq, providerById("groq").prefer)).toBe("llama-3.3-70b-versatile");
    expect(pickModel(groq, providerById("groq").preferVision)).toBe(
      "meta-llama/llama-4-scout-17b-16e-instruct",
    );
  });
});

describe("pedido e resposta", () => {
  const settings = newConnection("gemini", { apiKey: "k", model: "texto", visionModel: "visao" });

  it("usa o modelo de imagem quando há foto e manda a foto como image_url", () => {
    const body = buildBody(settings, {
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: "Transcreva" },
            { type: "image", dataUrl: "data:image/jpeg;base64,AAA" },
          ],
        },
      ],
    });
    expect(body.model).toBe("visao");
    expect(body.messages[0]?.content).toEqual([
      { type: "text", text: "Transcreva" },
      { type: "image_url", image_url: { url: "data:image/jpeg;base64,AAA" } },
    ]);
    expect(buildBody(settings, { messages: [{ role: "user", content: "oi" }] }).model).toBe(
      "texto",
    );
  });

  it("lê o texto (tirando o raciocínio) e JSON cercado de crases", () => {
    expect(textOf({ choices: [{ message: { content: "<think>hmm</think>Olá" } }] })).toBe("Olá");
    expect(textOf({ choices: [{ message: { content: [{ text: "a" }, { text: "b" }] } }] })).toBe(
      "ab",
    );
    expect(parseJson('Aqui:\n```json\n[{"front":"F","back":"V"}]\n```')).toEqual([
      { front: "F", back: "V" },
    ]);
    expect(parseJson("sem json")).toBeNull();
  });

  it("traduz os erros do provedor", () => {
    expect(errorFor(401, "{}", false).code).toBe("invalid_key");
    expect(errorFor(429, "{}", false).code).toBe("rate_limited");
    expect(
      errorFor(400, '{"error":{"message":"model does not support image input"}}', true).code,
    ).toBe("no_vision");
    expect(errorFor(404, "{}", false).code).toBe("model_not_found");
  });

  it("pronta com ao menos uma IA ligada, com chave e modelo", () => {
    const ready = { ...AI_DEFAULTS, connections: [newConnection(), settings] };
    expect(aiReady(AI_DEFAULTS)).toBe(false);
    expect(aiReady(ready)).toBe(true);
    expect(aiReady({ ...ready, source: "subscription" })).toBe(false);
    expect(
      aiReady({ ...ready, connections: [{ ...settings, enabled: false }, newConnection()] }),
    ).toBe(false);
  });
});

describe("configuração antiga (uma IA só)", () => {
  it("vira a primeira da lista, com chave, modelos e avisos aceitos", () => {
    const migrated = migrateAiSettings(
      {
        source: "own",
        provider: "groq",
        baseUrl: "",
        apiKey: "segredo",
        model: "llama-3.3-70b",
        visionModel: "llama-4-scout",
        consents: { "gerar-cards": true },
      },
      0,
    );
    expect(migrated.fallback).toBe("ask");
    expect(migrated.consents).toEqual({ "gerar-cards": true });
    expect(migrated.connections).toHaveLength(1);
    expect(migrated.connections[0]).toMatchObject({
      provider: "groq",
      apiKey: "segredo",
      model: "llama-3.3-70b",
      visionModel: "llama-4-scout",
      enabled: true,
    });
    expect(aiReady(migrated)).toBe(true);
    expect(migrateAiSettings(undefined, 0).connections).toHaveLength(1);
  });
});
