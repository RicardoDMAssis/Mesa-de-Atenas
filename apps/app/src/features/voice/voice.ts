import { Capacitor } from "@capacitor/core";
import { SpeechRecognition } from "@capacitor-community/speech-recognition";
import { TextToSpeech } from "@capacitor-community/text-to-speech";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { useMascotStore } from "../../stores/mascot";
import { ensureAiConsent } from "../ai/consent";
import { canTranscribe, encodeWav, transcribe } from "./transcribe";

/*
 * Voz da conversa com o mascote: ouvir a pergunta (reconhecimento de fala) e ler a resposta em
 * voz alta. No Android, pelos serviços de voz do próprio sistema (plugins nativos); no navegador,
 * pela Web Speech API (no Chrome, o reconhecimento usa o serviço do Google) ou, onde ela não existe
 * ou não funciona, gravando e transcrevendo pela IA do usuário. Português do Brasil.
 */

const LANG = "pt-BR";

type WebRecognition = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult:
    | ((e: {
        results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }>;
      }) => void)
    | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};

function webRecognition(): (new () => WebRecognition) | null {
  const w = window as unknown as {
    SpeechRecognition?: new () => WebRecognition;
    webkitSpeechRecognition?: new () => WebRecognition;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/** O aparelho consegue ouvir? (No navegador sem reconhecimento de fala, ouve pela IA.) */
export async function canListen(): Promise<boolean> {
  if (Capacitor.isNativePlatform()) {
    try {
      return (await SpeechRecognition.available()).available;
    } catch {
      return false;
    }
  }
  return webRecognition() !== null || Boolean(navigator.mediaDevices?.getUserMedia);
}

export function canSpeak(): boolean {
  return Capacitor.isNativePlatform() || "speechSynthesis" in window;
}

export class VoiceError extends Error {}

export interface Listening {
  /** Para de ouvir e devolve o que foi entendido. */
  stop: () => Promise<string>;
  /** Desiste (sem usar o texto). */
  cancel: () => void;
  /** Resolve quando a pessoa termina de falar (uma pausa longa) com o texto final. */
  done: Promise<string>;
}

/** Pausa na fala que conta como "terminei". */
const SILENCE_MS = 2500;
/** Sem ouvir nada desde o começo: desiste. */
const NO_SPEECH_MS = 8000;
/** Uma fala não passa disso. */
const MAX_MS = 120_000;

const NO_ENGINE =
  "Este navegador não reconhece fala sozinho. Configure a IA (Gemini, Groq, OpenAI ou OpenRouter) em Ajustes › Inteligência artificial para ouvir por ela, ou use o Chrome.";

/** Como a fala é captada: o reconhecedor do Android, o do navegador ou a gravação + IA. */
interface Engine {
  /** Para de captar e entrega o que faltar (resultado final, transcrição). */
  finish: () => Promise<void>;
  abort: () => void;
}

const joinText = (a: string, b: string) => [a.trim(), b.trim()].filter(Boolean).join(" ");

/**
 * Uma fala. Os reconhecedores do sistema encerram na primeira pausa curta; aqui eles são
 * religados até a pessoa ficar `SILENCE_MS` sem falar, e os pedaços são juntados.
 */
class Capture {
  readonly done: Promise<string>;
  engine: Engine | null = null;
  private committed = "";
  private current = "";
  private started = Date.now();
  private lastActivity = 0;
  private state: "on" | "finishing" | "off" = "on";
  private timer: ReturnType<typeof setInterval>;
  private resolve: (text: string) => void = () => {};
  private reject: (error: Error) => void = () => {};

  constructor(private onText: (text: string) => void) {
    this.done = new Promise<string>((resolve, reject) => {
      this.resolve = resolve;
      this.reject = reject;
    });
    this.done.catch(() => {}); // quem usa trata; evita aviso de rejeição solta
    this.timer = setInterval(() => this.tick(), 200);
  }

  get active() {
    return this.state === "on";
  }
  get text() {
    return joinText(this.committed, this.current);
  }

  /** Texto parcial do pedaço atual (o reconhecedor manda o pedaço inteiro a cada vez). */
  heard(partial: string) {
    if (this.state === "off") return;
    if (partial !== this.current && partial.trim()) this.activity();
    this.current = partial;
    this.onText(this.text);
  }

  /** O pedaço atual terminou: guarda e começa outro. */
  commit() {
    this.committed = this.text;
    this.current = "";
  }

  /** Há alguém falando (adia o fim). */
  activity() {
    this.lastActivity = Date.now();
  }

  /** Recomeça a contar (ao trocar de jeito de ouvir). */
  restartClock() {
    this.started = Date.now();
    this.lastActivity = 0;
  }

  private tick() {
    if (this.state !== "on") return;
    const now = Date.now();
    const quiet = this.lastActivity
      ? now - this.lastActivity > SILENCE_MS
      : now - this.started > NO_SPEECH_MS;
    if (quiet || now - this.started > MAX_MS) void this.stop();
  }

  async stop(): Promise<string> {
    if (this.state === "on") {
      this.state = "finishing";
      clearInterval(this.timer);
      try {
        await this.engine?.finish();
      } catch (e) {
        this.fail(e instanceof Error ? e : new VoiceError("Não deu para ouvir. Tente de novo."));
      }
      if (this.state === "finishing") {
        this.state = "off";
        this.resolve(this.text);
      }
    }
    return this.done.catch(() => "");
  }

  cancel() {
    if (this.state === "off") return;
    this.state = "off";
    clearInterval(this.timer);
    this.committed = this.current = "";
    this.engine?.abort();
    this.resolve("");
  }

  fail(error: Error) {
    if (this.state === "off") return;
    this.state = "off";
    clearInterval(this.timer);
    this.engine?.abort();
    this.reject(error);
  }

  listening(): Listening {
    return { done: this.done, stop: () => this.stop(), cancel: () => this.cancel() };
  }
}

/** Começa a ouvir. `onText` recebe o texto parcial enquanto a pessoa fala. */
export async function listen(onText: (text: string) => void): Promise<Listening> {
  const capture = new Capture(onText);
  try {
    if (Capacitor.isNativePlatform()) capture.engine = await nativeEngine(capture);
    else {
      const Recognition = webRecognition();
      capture.engine =
        Recognition && !webSpeechBroken()
          ? webEngine(capture, Recognition)
          : await recorderEngine(capture);
    }
  } catch (e) {
    capture.cancel();
    throw e;
  }
  return capture.listening();
}

// ---------- Android ----------

async function nativeEngine(capture: Capture): Promise<Engine> {
  const permission = await SpeechRecognition.requestPermissions();
  if (permission.speechRecognition !== "granted") {
    throw new VoiceError(
      "Sem permissão para usar o microfone. Libere nas configurações do Android.",
    );
  }
  let since = 0; // quando o pedaço atual começou
  let ended = 0; // quando o Android avisou o fim da fala do pedaço (0 = ainda ouvindo)
  let heardInRun = false;
  let restarting = false;
  let onFinal: (() => void) | null = null;

  const begin = async () => {
    restarting = true;
    since = Date.now();
    ended = 0;
    heardInRun = false;
    await SpeechRecognition.start({
      language: LANG,
      partialResults: true,
      popup: false,
      maxResults: 1,
    }).catch(() => {});
    restarting = false;
  };
  const next = () => {
    if (!capture.active || restarting) return;
    capture.commit();
    void begin();
  };

  // O resultado final de cada pedaço também chega por aqui, logo depois do "stopped".
  const partial = await SpeechRecognition.addListener("partialResults", (data) => {
    const text = data.matches?.[0];
    if (text === undefined) return;
    heardInRun = true;
    capture.heard(text);
    if (onFinal) onFinal();
    else if (ended) next(); // era o final de um pedaço: ouve o próximo
  });
  const state = await SpeechRecognition.addListener("listeningState", (data) => {
    if (data.status === "stopped") ended = Date.now();
    else capture.activity();
  });
  // O Android encerra sozinho numa pausa ou sem ouvir nada (e nesse caso não avisa): religa.
  const watchdog = setInterval(async () => {
    if (!capture.active || restarting || Date.now() - since < 1000) return;
    if (ended && Date.now() - ended < 1000) return; // esperando o resultado final
    const { listening } = await SpeechRecognition.isListening().catch(() => ({
      listening: true,
    }));
    if (!listening) next();
  }, 300);

  const release = () => {
    clearInterval(watchdog);
    void partial.remove();
    void state.remove();
  };
  await begin();
  return {
    finish: async () => {
      clearInterval(watchdog);
      const waitFinal = heardInRun && !ended;
      await SpeechRecognition.stop().catch(() => {});
      if (waitFinal) {
        await new Promise<void>((resolve) => {
          onFinal = resolve;
          setTimeout(resolve, 800);
        });
      }
      release();
    },
    abort: () => {
      release();
      void SpeechRecognition.stop().catch(() => {});
    },
  };
}

// ---------- navegador (Web Speech) ----------

const BROKEN_KEY = "estudarella:fala-do-navegador-falha";
let brokenNow = false;

/** O reconhecimento do navegador existe mas não funciona (Chromium sem o serviço do Google…). */
function webSpeechBroken(): boolean {
  if (brokenNow) return true;
  try {
    return localStorage.getItem(BROKEN_KEY) === "1";
  } catch {
    return false;
  }
}

function markWebSpeechBroken() {
  brokenNow = true;
  try {
    localStorage.setItem(BROKEN_KEY, "1");
  } catch {}
}

function webEngine(capture: Capture, Recognition: new () => WebRecognition): Engine {
  const r = new Recognition();
  r.lang = LANG;
  r.interimResults = true;
  r.continuous = true;
  let ending: (() => void) | null = null;
  let broken = false;
  r.onresult = (e) => {
    capture.heard(
      Array.from(e.results)
        .map((result) => result[0]?.transcript ?? "")
        .join(""),
    );
  };
  r.onerror = (e) => {
    if (e.error === "no-speech" || e.error === "aborted") return;
    if (e.error === "not-allowed") {
      capture.fail(new VoiceError("Sem permissão para usar o microfone."));
    } else if (
      e.error === "network" ||
      e.error === "service-not-allowed" ||
      e.error === "language-not-supported"
    ) {
      broken = true;
    } else {
      capture.fail(new VoiceError("Não deu para ouvir. Tente de novo."));
    }
  };
  r.onend = () => {
    if (ending) return ending();
    if (!capture.active) return;
    if (broken) {
      // O serviço do navegador não responde: passa a ouvir pela IA.
      markWebSpeechBroken();
      capture.restartClock();
      recorderEngine(capture).then(
        (engine) => {
          if (capture.active) capture.engine = engine;
          else engine.abort();
        },
        (e) => capture.fail(e),
      );
      return;
    }
    // Encerrou numa pausa (ou no limite do navegador): continua ouvindo.
    capture.commit();
    try {
      r.start();
    } catch {
      capture.fail(new VoiceError("Não deu para ouvir. Tente de novo."));
    }
  };
  r.start();
  return {
    finish: () =>
      new Promise<void>((resolve) => {
        ending = resolve;
        r.stop();
        setTimeout(resolve, 1500);
      }),
    abort: () => {
      ending = () => {};
      r.abort();
    },
  };
}

// ---------- gravação + IA ----------

async function recorderEngine(capture: Capture): Promise<Engine> {
  if (!canTranscribe() || !navigator.mediaDevices?.getUserMedia) throw new VoiceError(NO_ENGINE);
  try {
    await ensureAiConsent("voz", "Ouvir a sua fala pela IA", "a gravação do que você falar");
  } catch (e) {
    throw new VoiceError(e instanceof Error ? e.message : NO_ENGINE);
  }
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true },
    });
  } catch {
    throw new VoiceError("Sem permissão para usar o microfone.");
  }
  const ctx = new AudioContext();
  void ctx.resume();
  const source = ctx.createMediaStreamSource(stream);
  const processor = ctx.createScriptProcessor(4096, 1, 1);
  const chunks: Float32Array[] = [];
  let floor = -1; // ruído de fundo
  let spoke = false;
  processor.onaudioprocess = (e) => {
    const data = e.inputBuffer.getChannelData(0);
    chunks.push(new Float32Array(data));
    let sum = 0;
    for (const s of data) sum += s * s;
    const rms = Math.sqrt(sum / data.length);
    if (floor < 0) floor = rms;
    if (rms > Math.max(0.01, floor * 3)) {
      spoke = true;
      capture.activity();
    } else {
      floor = floor * 0.95 + rms * 0.05;
    }
  };
  source.connect(processor);
  processor.connect(ctx.destination); // sem isso o Chrome não entrega o áudio
  const release = () => {
    processor.onaudioprocess = null;
    processor.disconnect();
    source.disconnect();
    for (const track of stream.getTracks()) track.stop();
    void ctx.close().catch(() => {});
  };
  return {
    finish: async () => {
      release();
      if (!spoke) return;
      capture.heard("…");
      try {
        capture.heard(await transcribe(encodeWav(chunks, ctx.sampleRate)));
      } catch (e) {
        capture.heard("");
        throw new VoiceError(e instanceof Error ? e.message : "Não deu para entender a fala.");
      }
    },
    abort: release,
  };
}

// ---------- vozes ----------

/** Voz de um mascote: qual voz do aparelho, tom e velocidade. */
export interface VoicePrefs {
  /** `voiceURI` da voz escolhida; `null` usa a voz padrão do aparelho em português. */
  voice: string | null;
  /** 0,5 (grave) a 2 (agudo). */
  pitch: number;
  /** 0,5 (devagar) a 2 (rápido). */
  rate: number;
}

export const DEFAULT_VOICE: VoicePrefs = { voice: null, pitch: 1, rate: 1 };

/** Preferência do aparelho (as vozes instaladas mudam de um aparelho para outro). */
export const useVoicePrefs = create<{
  byMascot: Record<string, VoicePrefs>;
  set: (mascotId: string, prefs: Partial<VoicePrefs>) => void;
}>()(
  persist(
    (set) => ({
      byMascot: {},
      set: (mascotId, prefs) =>
        set((s) => ({
          byMascot: {
            ...s.byMascot,
            [mascotId]: { ...DEFAULT_VOICE, ...s.byMascot[mascotId], ...prefs },
          },
        })),
    }),
    { name: "estudarella:vozes" },
  ),
);

/** Voz do mascote escolhido agora. */
export function voiceFor(mascotId: string | null | undefined): VoicePrefs {
  return (mascotId && useVoicePrefs.getState().byMascot[mascotId]) || DEFAULT_VOICE;
}

export interface VoiceOption {
  id: string;
  name: string;
  lang: string;
  /** Funciona sem internet. */
  local: boolean;
  /** Posição na lista do sistema (o plugin do Android escolhe a voz pelo índice). */
  index: number;
}

let nativeVoices: Promise<VoiceOption[]> | null = null;

function webVoices(): Promise<SpeechSynthesisVoice[]> {
  const now = speechSynthesis.getVoices();
  if (now.length) return Promise.resolve(now);
  // No Chrome a lista chega depois, pelo evento `voiceschanged`.
  return new Promise((resolve) => {
    const done = () => resolve(speechSynthesis.getVoices());
    speechSynthesis.addEventListener("voiceschanged", done, { once: true });
    setTimeout(done, 1500);
  });
}

async function allVoices(): Promise<VoiceOption[]> {
  if (Capacitor.isNativePlatform()) {
    nativeVoices ??= TextToSpeech.getSupportedVoices()
      .then(({ voices }) =>
        voices.map((v, index) => ({
          id: v.voiceURI,
          name: v.name,
          lang: v.lang,
          local: v.localService,
          index,
        })),
      )
      .catch(() => {
        nativeVoices = null;
        return [];
      });
    return nativeVoices;
  }
  if (!("speechSynthesis" in window)) return [];
  return (await webVoices()).map((v, index) => ({
    id: v.voiceURI,
    name: v.name,
    lang: v.lang,
    local: v.localService,
    index,
  }));
}

const isPortuguese = (lang: string) => /^pt([-_]|$)/i.test(lang);

/** Vozes em português do aparelho (as do Brasil primeiro). */
export async function listVoices(): Promise<VoiceOption[]> {
  const brazil = (lang: string) => /^pt[-_]BR$/i.test(lang);
  return (await allVoices())
    .filter((v) => isPortuguese(v.lang))
    .sort(
      (a, b) =>
        Number(brazil(b.lang)) - Number(brazil(a.lang)) ||
        Number(b.local) - Number(a.local) ||
        a.name.localeCompare(b.name),
    );
}

/** Nome legível de uma voz (os do Android vêm como "pt-br-x-afs-local"). */
export function voiceLabel(v: VoiceOption, position: number): string {
  const where = v.local ? "no aparelho" : "precisa de internet";
  const country = /BR$/i.test(v.lang) ? "Brasil" : /PT$/i.test(v.lang) ? "Portugal" : v.lang;
  const readable = /^[a-z]{2}[-_][a-z]{2}-x-/i.test(v.name) ? `Voz ${position + 1}` : v.name;
  return `${readable} (${country}, ${where})`;
}

/** Quem está falando agora (o id da mensagem), para a tela mostrar. */
export const useSpeaking = create<{ id: string | null }>(() => ({ id: null }));

let speakToken = 0;

/**
 * Lê o texto em voz alta, com a voz do mascote escolhido (ou a indicada). Para a fala anterior,
 * se houver. Resolve quando termina de falar (ou quando é interrompida).
 */
export async function speak(id: string, text: string, prefs?: VoicePrefs): Promise<void> {
  await stopSpeaking();
  const token = ++speakToken;
  const clean = forSpeech(text);
  if (!clean) return;
  const voice = prefs ?? voiceFor(useMascotStore.getState().mascotId);
  const chosen = voice.voice ? (await allVoices()).find((v) => v.id === voice.voice) : undefined;
  if (token !== speakToken) return; // interrompida enquanto procurava a voz
  useSpeaking.setState({ id });
  try {
    if (Capacitor.isNativePlatform()) {
      await TextToSpeech.speak({
        text: clean,
        lang: chosen?.lang.replace("_", "-") ?? LANG,
        rate: voice.rate,
        pitch: voice.pitch,
        volume: 1.0,
        ...(chosen ? { voice: chosen.index } : {}),
      }).catch(() => {}); // interrompida (stop) também cai aqui
    } else {
      await new Promise<void>((resolve) => {
        const u = new SpeechSynthesisUtterance(clean);
        u.lang = LANG;
        u.rate = voice.rate;
        u.pitch = voice.pitch;
        const voices = speechSynthesis.getVoices();
        const match =
          (chosen && voices.find((v) => v.voiceURI === chosen.id)) ||
          voices.find((v) => v.lang.replace("_", "-") === LANG);
        if (match) {
          u.voice = match;
          u.lang = match.lang;
        }
        u.onend = () => resolve();
        u.onerror = () => resolve();
        speechSynthesis.speak(u);
      });
    }
  } finally {
    if (token === speakToken) useSpeaking.setState({ id: null });
  }
}

export async function stopSpeaking(): Promise<void> {
  speakToken++;
  useSpeaking.setState({ id: null });
  if (Capacitor.isNativePlatform()) await TextToSpeech.stop().catch(() => {});
  else if ("speechSynthesis" in window) speechSynthesis.cancel();
}

/** Texto bom para ouvir: sem marcações, sem emojis nem links. */
export function forSpeech(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/[*_`#>|]/g, "")
    .replace(/^\s*[-•]\s+/gm, "")
    .replace(/\p{Extended_Pictographic}/gu, "")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{2,}/g, "\n")
    .trim();
}
