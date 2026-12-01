import { create } from "zustand";
import { persist } from "zustand/middleware";
import { type ProviderId, providerById } from "./providers";

/**
 * Configuração da IA. Fica só neste aparelho (armazenamento local do app): não entra no backup,
 * não vai para o nosso servidor e plugins nunca a veem (rodam isolados, sem acesso a ela).
 */

/**
 * Uma IA da lista: provedor, chave e modelos. Pode haver várias do mesmo provedor (outra chave,
 * outro modelo). A ordem da lista é a ordem em que são tentadas quando uma falha.
 */
export interface AiConnection {
  id: string;
  provider: ProviderId;
  /** Endereço base (só para "custom"; os outros usam o do provedor). */
  baseUrl: string;
  apiKey: string;
  /** Modelo para texto e para ler imagens (vazio = escolher pela lista do provedor). */
  model: string;
  visionModel: string;
  /** Desligada: continua na lista, mas não é usada. */
  enabled: boolean;
}

/** Quando uma IA falha: perguntar se passa para a próxima, passar sozinho ou não tentar outra. */
export type AiFallback = "ask" | "auto" | "off";

export interface AiSettings {
  /** De onde vem a IA: a chave do usuário ou a assinatura (ainda não lançada). */
  source: "own" | "subscription";
  connections: AiConnection[];
  fallback: AiFallback;
  /** Funções em que o usuário já viu e aceitou o aviso do que é enviado. */
  consents: Record<string, true>;
}

const newId = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `ia-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

export function newConnection(
  provider: ProviderId = "gemini",
  values: Partial<AiConnection> = {},
): AiConnection {
  return {
    id: newId(),
    provider,
    baseUrl: "",
    apiKey: "",
    model: "",
    visionModel: "",
    enabled: true,
    ...values,
  };
}

export const AI_DEFAULTS: AiSettings = {
  source: "own",
  connections: [newConnection("gemini", { id: "ia-1" })],
  fallback: "ask",
  consents: {},
};

interface Actions {
  set: (v: Partial<AiSettings>) => void;
  updateConnection: (id: string, patch: Partial<AiConnection>) => void;
  /** Acrescenta no fim da lista e devolve o id. */
  addConnection: (provider?: ProviderId) => string;
  removeConnection: (id: string) => void;
  moveConnection: (id: string, direction: -1 | 1) => void;
}

/** Formato antigo (uma IA só), antes da lista. */
interface LegacySettings {
  provider?: ProviderId;
  baseUrl?: string;
  apiKey?: string;
  model?: string;
  visionModel?: string;
}

export const useAiSettings = create<AiSettings & Actions>()(
  persist(
    (set) => ({
      ...AI_DEFAULTS,
      set: (values) => set(values),
      updateConnection: (id, patch) =>
        set((s) => ({
          connections: s.connections.map((c) => (c.id === id ? { ...c, ...patch } : c)),
        })),
      addConnection: (provider = "gemini") => {
        const c = newConnection(provider);
        set((s) => ({ connections: [...s.connections, c] }));
        return c.id;
      },
      removeConnection: (id) =>
        set((s) => {
          const rest = s.connections.filter((c) => c.id !== id);
          // Sempre sobra uma, nem que vazia, para o formulário ter onde escrever.
          return { connections: rest.length ? rest : [newConnection()] };
        }),
      moveConnection: (id, direction) =>
        set((s) => {
          const list = [...s.connections];
          const i = list.findIndex((c) => c.id === id);
          const j = i + direction;
          if (i < 0 || j < 0 || j >= list.length) return {};
          [list[i], list[j]] = [list[j] as AiConnection, list[i] as AiConnection];
          return { connections: list };
        }),
    }),
    {
      name: "estudarella:ia",
      version: 1,
      partialize: ({ source, connections, fallback, consents }) => ({
        source,
        connections,
        fallback,
        consents,
      }),
      migrate: (persisted, version) => migrateAiSettings(persisted, version),
    },
  ),
);

/** Versão 0: uma IA só, com os campos soltos. Vira a primeira (e única) da lista. */
export function migrateAiSettings(persisted: unknown, version: number): AiSettings {
  const old = (persisted ?? {}) as Partial<AiSettings> & LegacySettings;
  if (version >= 1 && Array.isArray(old.connections)) return { ...AI_DEFAULTS, ...old };
  const { provider, baseUrl, apiKey, model, visionModel, ...rest } = old;
  return {
    ...AI_DEFAULTS,
    ...rest,
    fallback: "ask",
    connections: [
      newConnection(provider ?? "gemini", {
        baseUrl: baseUrl ?? "",
        apiKey: apiKey ?? "",
        model: model ?? "",
        visionModel: visionModel ?? "",
      }),
    ],
  };
}

/** Esta IA tem o necessário para ser chamada? */
export function connectionReady(c: AiConnection): boolean {
  if (c.provider === "custom") return Boolean(c.baseUrl.trim() && c.model.trim());
  return Boolean(c.apiKey.trim() && c.model.trim());
}

/** IAs ligadas e completas, na ordem da lista. */
export function activeConnections(s: AiSettings = useAiSettings.getState()): AiConnection[] {
  if (s.source !== "own") return [];
  return s.connections.filter((c) => c.enabled && connectionReady(c));
}

/** A IA está pronta para usar? (Ao menos uma da lista.) */
export function aiReady(s: AiSettings = useAiSettings.getState()): boolean {
  return activeConnections(s).length > 0;
}

/** Nome curto para mostrar: "Gemini · gemini-3.5-flash". */
export function connectionName(c: AiConnection): string {
  const provider = providerById(c.provider).name.replace(/\s*\(.*\)$/, "");
  return c.model.trim() ? `${provider} · ${c.model.trim()}` : provider;
}
