import { create } from "zustand";
import { type AiConnection, type AiSettings, activeConnections, useAiSettings } from "./settings";

/*
 * Várias IAs na lista: um pedido vai para a primeira; se ela falhar por um motivo que outra IA
 * pode contornar (limite, serviço fora, chave recusada, modelo sumido…), o app pergunta se passa
 * para a próxima (ou passa sozinho, conforme os Ajustes). A IA que falhou descansa um pouco:
 * os pedidos seguintes começam pela próxima, sem perguntar de novo.
 */

/** Códigos de erro (de `AiError`) em que vale tentar outra IA. */
const RETRY_CODES = new Set([
  "rate_limited",
  "network",
  "provider",
  "invalid_key",
  "model_not_found",
  "no_vision",
]);

/** Tempo de descanso da IA que falhou (os pedidos seguintes começam pela próxima). */
export const REST_MS = 3 * 60_000;

/** Descanso por IA. A chave inclui a configuração: mudar a chave ou o modelo zera o descanso. */
const resting = new Map<string, number>();
const restKey = (c: AiConnection) =>
  [c.id, c.provider, c.baseUrl, c.apiKey, c.model, c.visionModel].join("|");

export function restConnection(c: AiConnection, now = Date.now()): void {
  resting.set(restKey(c), now + REST_MS);
}

export function isResting(c: AiConnection, now = Date.now()): boolean {
  return (resting.get(restKey(c)) ?? 0) > now;
}

export function clearResting(): void {
  resting.clear();
}

/** Ordem de tentativa: as que estão descansando vão para o fim (na ordem da lista). */
export function attemptOrder(list: AiConnection[], now = Date.now()): AiConnection[] {
  return [...list.filter((c) => !isResting(c, now)), ...list.filter((c) => isResting(c, now))];
}

export interface FallbackQuestion {
  failed: AiConnection;
  /** Mensagem do erro, para o usuário. */
  reason: string;
  next: AiConnection;
}

export type FallbackAnswer = "next" | "always" | "cancel";

interface Pending extends FallbackQuestion {
  resolve: (answer: FallbackAnswer) => void;
}

export const useFallbackPending = create<{ pending: Pending | null }>(() => ({ pending: null }));

/** Pergunta ao usuário se passa para a próxima IA. Cancelar o pedido responde "cancel". */
export function askFallback(
  question: FallbackQuestion,
  signal?: AbortSignal,
): Promise<FallbackAnswer> {
  return new Promise<FallbackAnswer>((resolve) => {
    useFallbackPending.getState().pending?.resolve("cancel");
    const done = (answer: FallbackAnswer) => {
      signal?.removeEventListener("abort", onAbort);
      if (useFallbackPending.getState().pending?.resolve === done) {
        useFallbackPending.setState({ pending: null });
      }
      resolve(answer);
    };
    const onAbort = () => done("cancel");
    signal?.addEventListener("abort", onAbort);
    useFallbackPending.setState({ pending: { ...question, resolve: done } });
  });
}

interface ErrorLike {
  code?: string;
  message: string;
}

export interface FallbackOptions {
  signal?: AbortSignal;
  /** Só estas IAs servem (ex.: transcrição não funciona com "Outro"). */
  filter?: (c: AiConnection) => boolean;
  /** `false` quando já não dá para recomeçar (ex.: parte da resposta já apareceu na tela). */
  canRetry?: () => boolean;
  /** Para testes: responde no lugar do usuário. */
  ask?: (question: FallbackQuestion, signal?: AbortSignal) => Promise<FallbackAnswer>;
  settings?: AiSettings;
}

/**
 * Roda `run` na primeira IA da lista e, se ela falhar com um erro que outra IA pode contornar,
 * nas seguintes (perguntando antes, conforme os Ajustes). Devolve o resultado da que funcionou.
 * Lança `noneReady()` se não houver IA pronta, e o último erro se todas falharem.
 */
export async function withFallback<T>(
  run: (c: AiConnection) => Promise<T>,
  noneReady: () => Error,
  options: FallbackOptions = {},
): Promise<T> {
  const settings = options.settings ?? useAiSettings.getState();
  const all = activeConnections(settings).filter(options.filter ?? (() => true));
  if (all.length === 0) throw noneReady();
  const order = settings.fallback === "off" ? all.slice(0, 1) : attemptOrder(all);
  let mode = settings.fallback;
  let lastError: unknown;
  for (let i = 0; i < order.length; i++) {
    const connection = order[i] as AiConnection;
    try {
      return await run(connection);
    } catch (error) {
      lastError = error;
      const code = (error as ErrorLike)?.code;
      if (!code || !RETRY_CODES.has(code)) throw error;
      // "Não lê imagens" é desta pergunta, não da IA: ela continua boa para texto.
      if (code !== "no_vision") restConnection(connection);
      const next = order[i + 1];
      if (!next || options.signal?.aborted || options.canRetry?.() === false) throw error;
      if (mode === "ask") {
        const answer = await (options.ask ?? askFallback)(
          { failed: connection, reason: (error as ErrorLike).message, next },
          options.signal,
        );
        if (answer === "cancel") throw error;
        if (answer === "always") {
          mode = "auto";
          useAiSettings.getState().set({ fallback: "auto" });
        }
      }
    }
  }
  throw lastError;
}
