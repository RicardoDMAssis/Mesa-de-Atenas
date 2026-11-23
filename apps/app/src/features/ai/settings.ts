import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { ProviderId } from "./providers";

/**
 * Configuração da IA. Fica só neste aparelho (armazenamento local do app): não entra no backup,
 * não vai para o nosso servidor e plugins nunca a veem (rodam isolados, sem acesso a ela).
 */
export interface AiSettings {
  /** De onde vem a IA: a chave do usuário ou a assinatura (ainda não lançada). */
  source: "own" | "subscription";
  provider: ProviderId;
  /** Endereço base (só para "custom"; os outros usam o do provedor). */
  baseUrl: string;
  apiKey: string;
  /** Modelo para texto e para ler imagens (vazio = escolher pela lista do provedor). */
  model: string;
  visionModel: string;
  /** Funções em que o usuário já viu e aceitou o aviso do que é enviado. */
  consents: Record<string, true>;
}

export const AI_DEFAULTS: AiSettings = {
  source: "own",
  provider: "gemini",
  baseUrl: "",
  apiKey: "",
  model: "",
  visionModel: "",
  consents: {},
};

export const useAiSettings = create<AiSettings & { set: (v: Partial<AiSettings>) => void }>()(
  persist(
    (set) => ({
      ...AI_DEFAULTS,
      set: (values) => set(values),
    }),
    { name: "estudarella:ia" },
  ),
);

/** A IA está pronta para usar? */
export function aiReady(s: AiSettings = useAiSettings.getState()): boolean {
  if (s.source !== "own") return false;
  if (s.provider === "custom") return Boolean(s.baseUrl.trim() && s.model.trim());
  return Boolean(s.apiKey.trim() && s.model.trim());
}
