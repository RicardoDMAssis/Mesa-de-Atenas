import {
  AiError,
  aiError,
  baseUrlOf,
  errorFor,
  headersFor,
  send,
  textOf,
  tracked,
} from "../ai/client";
import { withFallback } from "../ai/fallback";
import { providerById } from "../ai/providers";
import {
  type AiConnection,
  type AiSettings,
  activeConnections,
  useAiSettings,
} from "../ai/settings";
import { type TokenUsage, usageOf } from "../ai/usage";

/*
 * Fala → texto pela IA do usuário, para quando o navegador não reconhece fala sozinho (Firefox,
 * Chromium sem o serviço do Google…). Groq e OpenAI têm um serviço próprio de transcrição;
 * Gemini e OpenRouter recebem o áudio na conversa e devolvem o que foi dito.
 */

/** "Outro" (Ollama…) não tem como receber áudio. */
const hearsAudio = (c: AiConnection) => c.provider !== "custom";

/** Alguma IA da lista consegue transcrever áudio? */
export function canTranscribe(settings: AiSettings = useAiSettings.getState()): boolean {
  return activeConnections(settings).some(hearsAudio);
}

const TRANSCRIBE_MODEL: Partial<Record<AiConnection["provider"], string>> = {
  groq: "whisper-large-v3-turbo",
  openai: "gpt-4o-mini-transcribe",
};

const PROMPT =
  "Transcreva exatamente o que é dito neste áudio, em português do Brasil. Responda só com a " +
  "transcrição, sem aspas nem comentários. Se não houver fala, responda com uma linha vazia.";

/** Transcreve com a primeira IA da lista que ouve áudio (e, se falhar, com as seguintes). */
export function transcribe(wav: Blob): Promise<string> {
  return withFallback(
    async (c) => {
      const { text } = await tracked(c, { feature: "Transcrever voz" }, async () => ({
        ...(await transcribeWith(c, wav)),
        model: c.model,
        connectionId: c.id,
      }));
      return text;
    },
    () => aiError("not_configured"),
    { filter: hearsAudio },
  );
}

async function transcribeWith(
  settings: AiConnection,
  wav: Blob,
): Promise<{ text: string; usage: TokenUsage | null }> {
  const model = TRANSCRIBE_MODEL[settings.provider];
  if (model) {
    // Serviço de transcrição (multipart). Só é usado no navegador: no app, quem ouve é o Android.
    const form = new FormData();
    form.append("file", wav, "fala.wav");
    form.append("model", model);
    form.append("language", "pt");
    form.append("response_format", "json");
    let res: Response;
    try {
      res = await fetch(`${baseUrlOf(settings)}/audio/transcriptions`, {
        method: "POST",
        headers: headersFor(settings, false),
        body: form,
      });
    } catch {
      throw aiError("network");
    }
    const body = await res.text();
    if (!res.ok) throw errorFor(res.status, body, false);
    try {
      const data = JSON.parse(body) as { text?: unknown };
      // O serviço de transcrição cobra por tempo de áudio, não por tokens.
      return { text: String(data.text ?? "").trim(), usage: usageOf(data) };
    } catch {
      throw aiError("provider", "resposta inválida");
    }
  }

  // Gemini e OpenRouter: o áudio vai na conversa, no formato da OpenAI (`input_audio`).
  const data = await base64(wav);
  const res = await send(
    "POST",
    `${baseUrlOf(settings)}/chat/completions`,
    headersFor(settings, true),
    {
      model: settings.model.trim(),
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: PROMPT },
            { type: "input_audio", input_audio: { data, format: "wav" } },
          ],
        },
      ],
      temperature: 0,
      ...(providerById(settings.provider).extra ?? {}),
    },
  );
  if (res.status < 200 || res.status >= 300) throw errorFor(res.status, res.text, false);
  try {
    const data = JSON.parse(res.text);
    return { text: textOf(data), usage: usageOf(data) };
  } catch (e) {
    if (e instanceof AiError) throw e;
    throw aiError("provider", "resposta inválida");
  }
}

function base64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/** Junta os pedaços gravados num WAV mono de 16 kHz (16 bits), o que todos os provedores aceitam. */
export function encodeWav(chunks: Float32Array[], rate: number, target = 16_000): Blob {
  const total = chunks.reduce((n, c) => n + c.length, 0);
  const all = new Float32Array(total);
  let offset = 0;
  for (const c of chunks) {
    all.set(c, offset);
    offset += c.length;
  }
  const ratio = rate / target;
  const length = Math.floor(total / ratio);
  const buffer = new ArrayBuffer(44 + length * 2);
  const v = new DataView(buffer);
  const ascii = (at: number, s: string) => {
    for (let i = 0; i < s.length; i++) v.setUint8(at + i, s.charCodeAt(i));
  };
  ascii(0, "RIFF");
  v.setUint32(4, 36 + length * 2, true);
  ascii(8, "WAVE");
  ascii(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, 1, true); // mono
  v.setUint32(24, target, true);
  v.setUint32(28, target * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  ascii(36, "data");
  v.setUint32(40, length * 2, true);
  for (let i = 0; i < length; i++) {
    // Média das amostras que caem neste ponto (reduz a taxa sem serrilhar muito).
    const start = Math.floor(i * ratio);
    const end = Math.max(start + 1, Math.min(total, Math.floor((i + 1) * ratio)));
    let sum = 0;
    for (let j = start; j < end; j++) sum += all[j] ?? 0;
    const s = Math.max(-1, Math.min(1, sum / (end - start)));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([buffer], { type: "audio/wav" });
}
