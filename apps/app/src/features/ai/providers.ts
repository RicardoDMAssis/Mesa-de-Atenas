/*
 * Provedores de IA com a chave do próprio usuário (Fase 5, fonte 1). Todos falam a API
 * compatível com a da OpenAI (`/chat/completions`, `/models`), então um cliente só serve.
 * Os nomes de modelo mudam com frequência: o app lê a lista do provedor e escolhe sozinho
 * (`pickModel`); o usuário pode trocar.
 */

export type ProviderId = "gemini" | "groq" | "openrouter" | "openai" | "custom";

export interface Provider {
  id: ProviderId;
  name: string;
  baseUrl: string;
  /** Onde criar a chave. */
  keyUrl?: string;
  /** A chave é obrigatória? (Ollama local não pede.) */
  needsKey: boolean;
  /** Aviso mostrado antes do primeiro uso. */
  warning?: string;
  /** Preferência de modelo para texto e para imagem (o primeiro padrão que casar ganha). */
  prefer: RegExp[];
  preferVision: RegExp[];
  /** Parâmetros extras aceitos por esse provedor. */
  extra?: Record<string, unknown>;
}

export const PROVIDERS: Provider[] = [
  {
    id: "gemini",
    name: "Google Gemini (AI Studio)",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    keyUrl: "https://aistudio.google.com/apikey",
    needsKey: true,
    warning:
      "Na camada grátis, o Google pode usar o que você envia para melhorar os produtos dele. Evite mandar dados pessoais.",
    prefer: [/^gemini-[\d.]+-flash$/, /^gemini-.*flash/],
    preferVision: [/^gemini-[\d.]+-flash$/, /^gemini-.*flash/],
    // Os modelos novos sempre "pensam" antes; pouco basta para estudar e economiza a cota.
    extra: { reasoning_effort: "low" },
  },
  {
    id: "groq",
    name: "Groq",
    baseUrl: "https://api.groq.com/openai/v1",
    keyUrl: "https://console.groq.com/keys",
    needsKey: true,
    warning: "A camada grátis do Groq tem limite de pedidos por minuto e por dia.",
    prefer: [/llama-3\.3-70b/, /gpt-oss-120b/, /llama-4-maverick/, /llama/],
    preferVision: [/llama-4-maverick/, /llama-4-scout/, /vision/],
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    keyUrl: "https://openrouter.ai/settings/keys",
    needsKey: true,
    warning: "No OpenRouter, cada modelo tem o seu preço; os terminados em “:free” não cobram.",
    prefer: [/^google\/gemini-[\d.]+-flash$/, /^google\/gemini-.*flash/, /:free$/],
    preferVision: [/^google\/gemini-[\d.]+-flash$/, /^google\/gemini-.*flash/],
  },
  {
    id: "openai",
    name: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    keyUrl: "https://platform.openai.com/api-keys",
    needsKey: true,
    warning: "A OpenAI cobra por uso, conforme o modelo.",
    prefer: [/^gpt-[\d.]+-mini$/, /^gpt-.*mini/],
    preferVision: [/^gpt-[\d.]+-mini$/, /^gpt-.*mini/],
  },
  {
    id: "custom",
    name: "Outro (compatível com OpenAI, Ollama…)",
    baseUrl: "http://localhost:11434/v1",
    needsKey: false,
    prefer: [/.*/],
    preferVision: [/vl|vision|llava|gemma3|qwen.*vl/i],
  },
];

export const providerById = (id: ProviderId): Provider =>
  PROVIDERS.find((p) => p.id === id) ?? (PROVIDERS[0] as Provider);

/** Modelos que não servem para conversar (voz, imagem, embeddings…). */
const NOT_CHAT =
  /embed|tts|audio|speech|whisper|transcri|image-gen|imagen|veo|dall|moderation|guard|realtime|search|computer|live|native-audio|-image(-|$)/i;
/** Versões instáveis: só se não houver outra. */
const UNSTABLE = /preview|exp|beta|alpha|test/i;

/** Número de versão para ordenar ("gemini-3.5-flash" > "gemini-2.5-flash"). */
function version(id: string): number[] {
  return (id.match(/\d+(\.\d+)?/g) ?? []).map(Number);
}
function newer(a: string, b: string): number {
  const va = version(a);
  const vb = version(b);
  for (let i = 0; i < Math.max(va.length, vb.length); i++) {
    const d = (vb[i] ?? 0) - (va[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

/** Escolhe o modelo da lista do provedor seguindo a preferência. */
export function pickModel(ids: string[], prefer: RegExp[]): string | null {
  const usable = ids.filter((id) => !NOT_CHAT.test(id) && !/lite|nano/i.test(id));
  for (const stable of [true, false]) {
    for (const pattern of prefer) {
      const found = usable
        .filter((id) => pattern.test(id) && UNSTABLE.test(id) !== stable)
        .sort(newer);
      if (found[0]) return found[0];
    }
  }
  return usable[0] ?? ids[0] ?? null;
}
