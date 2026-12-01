import { Capacitor, CapacitorHttp } from "@capacitor/core";
import { withFallback } from "./fallback";
import { providerById } from "./providers";
import { type AiConnection, connectionName, useAiSettings } from "./settings";
import { type TokenUsage, usageOf, useAiUsage } from "./usage";

/*
 * Serviço interno de IA: uma função só (`aiChat`) para todas as funções do app e para os
 * plugins. Hoje a fonte é a chave do próprio usuário, chamando o provedor direto do aparelho;
 * a fonte "assinatura" (Edge Function do nosso servidor) entra aqui quando a conta for lançada.
 */

export type AiPart = { type: "text"; text: string } | { type: "image"; dataUrl: string };

export interface AiMessage {
  role: "system" | "user" | "assistant";
  content: string | AiPart[];
}

export interface AiRequest {
  messages: AiMessage[];
  maxTokens?: number;
  temperature?: number;
  signal?: AbortSignal;
  /** Função que pediu (para o registro de uso): "Gerar cards", "Conversa", "plugin: Foto"… */
  feature?: string;
}

/** Resposta da IA: o texto, o modelo e qual IA da lista respondeu. */
export interface AiResult {
  text: string;
  model: string;
  connectionId: string;
  /** Tokens gastos, quando o provedor informa. */
  usage: TokenUsage | null;
}

export type AiErrorCode =
  | "not_configured"
  | "subscription_unavailable"
  | "invalid_key"
  | "rate_limited"
  | "model_not_found"
  | "no_vision"
  | "network"
  | "aborted"
  | "provider";

export class AiError extends Error {
  constructor(
    readonly code: AiErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "AiError";
  }
}

const MESSAGES: Record<AiErrorCode, string> = {
  not_configured: "A IA não está configurada. Abra Ajustes › Inteligência artificial.",
  subscription_unavailable:
    "A IA da assinatura chega junto com a conta do Estudarella. Por enquanto, use a sua chave.",
  invalid_key: "O provedor recusou a chave. Confira em Ajustes › Inteligência artificial.",
  rate_limited:
    "Limite do provedor atingido (a camada grátis tem limite por minuto e por dia). Espere um pouco e tente de novo.",
  model_not_found:
    "O modelo escolhido não existe mais. Escolha outro em Ajustes › Inteligência artificial.",
  no_vision:
    "Este modelo não lê imagens. Escolha um modelo para imagens em Ajustes › Inteligência artificial.",
  network: "Sem conexão com o provedor de IA. Confira a internet.",
  aborted: "Cancelado.",
  provider: "O provedor de IA não respondeu direito. Tente de novo.",
};

export const aiError = (code: AiErrorCode, detail?: string) =>
  new AiError(code, detail ? `${MESSAGES[code]} (${detail})` : MESSAGES[code]);

const hasImage = (messages: AiMessage[]) =>
  messages.some((m) => typeof m.content !== "string" && m.content.some((p) => p.type === "image"));

/** Corpo do pedido no formato da OpenAI. */
export function buildBody(settings: AiConnection, request: AiRequest) {
  const provider = providerById(settings.provider);
  const vision = hasImage(request.messages);
  const model = (vision && settings.visionModel.trim()) || settings.model.trim();
  return {
    model,
    messages: request.messages.map((m) => ({
      role: m.role,
      content:
        typeof m.content === "string"
          ? m.content
          : m.content.map((p) =>
              p.type === "text"
                ? { type: "text", text: p.text }
                : { type: "image_url", image_url: { url: p.dataUrl } },
            ),
    })),
    max_tokens: request.maxTokens ?? 2000,
    temperature: request.temperature ?? 0.3,
    ...(provider.extra ?? {}),
  };
}

export function baseUrlOf(settings: AiConnection): string {
  const base =
    settings.provider === "custom" ? settings.baseUrl : providerById(settings.provider).baseUrl;
  return base.trim().replace(/\/+$/, "");
}

/** Texto da resposta (alguns modelos devolvem partes, ou o raciocínio entre <think>). */
export function textOf(data: unknown): string {
  const content = (data as { choices?: { message?: { content?: unknown } }[] })?.choices?.[0]
    ?.message?.content;
  const text =
    typeof content === "string"
      ? content
      : Array.isArray(content)
        ? content.map((p) => (typeof p?.text === "string" ? p.text : "")).join("")
        : "";
  return text.replace(/<think>[\s\S]*?<\/think>/g, "").trim();
}

/** Traduz a resposta de erro do provedor. */
export function errorFor(status: number, body: string, vision: boolean): AiError {
  const lower = body.toLowerCase();
  if (status === 401 || status === 403 || /api[_ ]?key|unauthori[sz]ed|permission/.test(lower)) {
    if (status === 401 || status === 403) return aiError("invalid_key");
  }
  if (status === 429 || /quota|rate limit|resource_exhausted/.test(lower))
    return aiError("rate_limited");
  if (vision && /image|vision|multimodal|image_url/.test(lower) && status === 400) {
    return aiError("no_vision");
  }
  if (status === 404 || /model.*(not found|does not exist|decommissioned)/.test(lower)) {
    return aiError("model_not_found");
  }
  const detail = body.match(/"message"\s*:\s*"([^"]{1,160})/)?.[1];
  return aiError("provider", detail ?? `HTTP ${status}`);
}

interface RawResponse {
  status: number;
  text: string;
}

/** POST/GET: no Android pelo HTTP nativo (sem CORS, serve até para Ollama na rede local). */
export async function send(
  method: "GET" | "POST",
  url: string,
  headers: Record<string, string>,
  body: unknown,
  signal?: AbortSignal,
): Promise<RawResponse> {
  if (signal?.aborted) throw aiError("aborted");
  try {
    if (Capacitor.isNativePlatform()) {
      const res = await CapacitorHttp.request({
        method,
        url,
        headers,
        data: body,
        connectTimeout: 30_000,
        readTimeout: 120_000,
        responseType: "text",
      });
      if (signal?.aborted) throw aiError("aborted");
      return {
        status: res.status,
        text: typeof res.data === "string" ? res.data : JSON.stringify(res.data),
      };
    }
    const res = await fetch(url, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    });
    return { status: res.status, text: await res.text() };
  } catch (error) {
    if (error instanceof AiError) throw error;
    if (signal?.aborted || (error as Error)?.name === "AbortError") throw aiError("aborted");
    throw aiError("network");
  }
}

export function headersFor(settings: AiConnection, json: boolean): Record<string, string> {
  const headers: Record<string, string> = {};
  if (json) headers["Content-Type"] = "application/json";
  if (settings.apiKey.trim()) headers.Authorization = `Bearer ${settings.apiKey.trim()}`;
  if (settings.provider === "openrouter") {
    headers["HTTP-Referer"] = "https://estudarella.app";
    headers["X-Title"] = "Estudarella";
  }
  return headers;
}

/** Sem IA pronta: na assinatura (ainda não lançada) ou sem nenhuma IA completa na lista. */
const noneReady = () =>
  useAiSettings.getState().source === "subscription"
    ? aiError("subscription_unavailable")
    : aiError("not_configured");

function checkConnection(settings: AiConnection) {
  if (
    !settings.model.trim() ||
    (providerById(settings.provider).needsKey && !settings.apiKey.trim())
  ) {
    throw aiError("not_configured");
  }
}

/**
 * Conversa com a IA e devolve o texto da resposta. Sem `connection`, usa a lista dos Ajustes:
 * a primeira IA e, se ela falhar, as seguintes (ver `fallback.ts`).
 */
export function aiChat(request: AiRequest, connection?: AiConnection): Promise<AiResult> {
  const run = (c: AiConnection) => tracked(c, request, () => chatWith(c, request));
  if (connection) return run(connection);
  return withFallback(run, noneReady, { signal: request.signal });
}

/** Anota no registro de uso o resultado de um pedido a uma IA (cancelado não conta). */
export async function tracked(
  connection: AiConnection,
  request: Pick<AiRequest, "feature">,
  run: () => Promise<AiResult>,
): Promise<AiResult> {
  const info = {
    connectionId: connection.id,
    label: connectionName(connection),
    feature: request.feature ?? "Outros",
  };
  try {
    const result = await run();
    useAiUsage.getState().record(info, { usage: result.usage });
    return result;
  } catch (error) {
    if (!(error instanceof AiError && error.code === "aborted")) {
      useAiUsage.getState().record(info, { failed: true });
    }
    throw error;
  }
}

async function chatWith(settings: AiConnection, request: AiRequest): Promise<AiResult> {
  checkConnection(settings);
  const body = buildBody(settings, request);
  const res = await send(
    "POST",
    `${baseUrlOf(settings)}/chat/completions`,
    headersFor(settings, true),
    body,
    request.signal,
  );
  if (res.status < 200 || res.status >= 300) {
    throw errorFor(res.status, res.text, hasImage(request.messages));
  }
  let data: unknown;
  try {
    data = JSON.parse(res.text);
  } catch {
    throw aiError("provider", "resposta inválida");
  }
  const text = textOf(data);
  if (!text) throw aiError("provider", "resposta vazia");
  return { text, model: body.model, connectionId: settings.id, usage: usageOf(data) };
}

/** Esconde o raciocínio (<think>…</think>), inclusive o que ainda não fechou. */
export function visibleAnswer(text: string): string {
  return text
    .replace(/<think>[\s\S]*?<\/think>/g, "")
    .replace(/<think>[\s\S]*$/, "")
    .replace(/^\s+/, "");
}

/**
 * Lê um fluxo SSE no formato da OpenAI ("data: {…}" por linha, "data: [DONE]" no fim) e devolve
 * os pedaços de texto. Recebe o texto acumulado até agora e o que ficou pela metade.
 */
export function parseSse(buffer: string): {
  deltas: string[];
  rest: string;
  done: boolean;
  /** Tokens gastos (vem no último pedaço, quando pedido com `include_usage`). */
  usage: TokenUsage | null;
} {
  const lines = buffer.split("\n");
  const rest = lines.pop() ?? "";
  const deltas: string[] = [];
  let done = false;
  let usage: TokenUsage | null = null;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line.startsWith("data:")) continue;
    const payload = line.slice(5).trim();
    if (payload === "[DONE]") {
      done = true;
      continue;
    }
    try {
      const data = JSON.parse(payload) as {
        choices?: { delta?: { content?: unknown } }[];
        error?: { message?: string };
      };
      if (data.error) throw aiError("provider", data.error.message);
      usage = usageOf(data) ?? usage;
      const content = data.choices?.[0]?.delta?.content;
      if (typeof content === "string" && content) deltas.push(content);
    } catch (error) {
      if (error instanceof AiError) throw error;
    }
  }
  return { deltas, rest, done, usage };
}

/**
 * Como `aiChat`, mas a resposta chega aos poucos (`onText` recebe o texto visível acumulado).
 * Se o serviço não aceitar fluxo (ou no Android com endereço sem CORS), cai na resposta inteira.
 */
export function aiStream(
  request: AiRequest,
  onText: (text: string) => void,
  connection?: AiConnection,
): Promise<AiResult> {
  const run = (c: AiConnection, show: (text: string) => void) =>
    tracked(c, request, () => streamWith(c, request, show));
  if (connection) return run(connection, onText);
  // Só passa para outra IA se a resposta ainda não começou a aparecer.
  let started = false;
  const show = (text: string) => {
    started = true;
    onText(text);
  };
  return withFallback((c) => run(c, show), noneReady, {
    signal: request.signal,
    canRetry: () => !started,
  });
}

async function streamWith(
  settings: AiConnection,
  request: AiRequest,
  onText: (text: string) => void,
): Promise<AiResult> {
  checkConnection(settings);
  const body = {
    ...buildBody(settings, request),
    stream: true,
    // Pede os tokens gastos no fim do fluxo. "Outro" (Ollama…) pode não conhecer a opção.
    ...(settings.provider === "custom" ? {} : { stream_options: { include_usage: true } }),
  };
  let res: Response;
  try {
    res = await fetch(`${baseUrlOf(settings)}/chat/completions`, {
      method: "POST",
      headers: headersFor(settings, true),
      body: JSON.stringify(body),
      signal: request.signal,
    });
  } catch (error) {
    if (request.signal?.aborted) throw aiError("aborted");
    // Sem fluxo (CORS, rede local no Android): tenta a resposta inteira pelo HTTP nativo.
    if (Capacitor.isNativePlatform()) {
      const whole = await chatWith(settings, request);
      onText(whole.text);
      return whole;
    }
    throw error instanceof AiError ? error : aiError("network");
  }
  if (!res.ok) throw errorFor(res.status, await res.text(), hasImage(request.messages));
  const type = res.headers.get("content-type") ?? "";
  if (!res.body || !type.includes("event-stream")) {
    // O serviço respondeu de uma vez (ignorou "stream").
    const data = JSON.parse(await res.text());
    const text = textOf(data);
    if (!text) throw aiError("provider", "resposta vazia");
    onText(text);
    return { text, model: body.model, connectionId: settings.id, usage: usageOf(data) };
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let full = "";
  let usage: TokenUsage | null = null;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const parsed = parseSse(buffer);
      buffer = parsed.rest;
      usage = parsed.usage ?? usage;
      if (parsed.deltas.length) {
        full += parsed.deltas.join("");
        onText(visibleAnswer(full));
      }
      // O último pedaço (com os tokens) pode vir depois do texto; "[DONE]" fecha.
      if (parsed.done) break;
    }
  } catch (error) {
    if (request.signal?.aborted) throw aiError("aborted");
    throw error instanceof AiError ? error : aiError("network");
  }
  const text = visibleAnswer(full).trim();
  if (!text) throw aiError("provider", "resposta vazia");
  return { text, model: body.model, connectionId: settings.id, usage };
}

/** Modelos disponíveis para a chave (para escolher e para validar a chave). */
export async function listModels(settings: AiConnection): Promise<string[]> {
  const res = await send(
    "GET",
    `${baseUrlOf(settings)}/models`,
    headersFor(settings, false),
    undefined,
  );
  if (res.status < 200 || res.status >= 300) throw errorFor(res.status, res.text, false);
  try {
    const data = JSON.parse(res.text) as { data?: { id?: string }[]; models?: { name?: string }[] };
    const ids = (data.data ?? [])
      .map((m) => m.id ?? "")
      .concat((data.models ?? []).map((m) => m.name ?? ""));
    return [...new Set(ids.map((id) => id.replace(/^models\//, "")).filter(Boolean))].sort();
  } catch {
    throw aiError("provider", "lista de modelos inválida");
  }
}

/** Lê um JSON no meio da resposta (os modelos às vezes cercam com ```json … ```). */
export function parseJson<T = unknown>(text: string): T | null {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/)?.[1] ?? text;
  const start = fenced.search(/[[{]/);
  if (start < 0) return null;
  const open = fenced[start];
  const close = open === "[" ? "]" : "}";
  const end = fenced.lastIndexOf(close);
  if (end <= start) return null;
  try {
    return JSON.parse(fenced.slice(start, end + 1)) as T;
  } catch {
    return null;
  }
}
