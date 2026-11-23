import { app } from "@estudarella/plugin-sdk";
import { createWorker, OEM, type Worker } from "tesseract.js";
import { layoutText } from "./cleanup";

/*
 * Leitura de texto (Tesseract) sem internet. O plugin roda num iframe isolado, então tudo o
 * que o worker precisa (o próprio script, o motor em WebAssembly e o modelo de português) é
 * lido da pasta do plugin e entregue como blob. O worker pede o modelo por `fetch`; um pequeno
 * script de partida troca esse endereço fictício ("idioma:") pelo blob do modelo.
 */

export interface Progress {
  stage: "loading" | "reading";
  /** 0 a 1. */
  progress: number;
}

/** Detecção de SIMD (o mesmo teste da biblioteca wasm-feature-detect). */
const SIMD_TEST = new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15,
  253, 98, 11,
]);

type ReadFile = (path: string) => Promise<ArrayBuffer>;

/** Como os arquivos do leitor são lidos (no app: da pasta do plugin; no banco de testes: fetch). */
let readFile: ReadFile = (path) => app.files.read(path);

export function setFileReader(read: ReadFile) {
  readFile = read;
}

async function blobUrl(path: string, type: string): Promise<string> {
  const data = await readFile(path);
  return URL.createObjectURL(new Blob([data], { type }));
}

let onProgress: (p: Progress) => void = () => {};
let current: Promise<Worker> | null = null;

async function start(): Promise<Worker> {
  const simd = WebAssembly.validate(SIMD_TEST);
  const [workerUrl, coreUrl, langUrl] = await Promise.all([
    blobUrl("ocr/worker.min.js", "text/javascript"),
    blobUrl(simd ? "ocr/core-simd.js" : "ocr/core.js", "text/javascript"),
    blobUrl("ocr/por.traineddata.bin", "application/gzip"),
  ]);
  const boot = [
    `const modelo = ${JSON.stringify(langUrl)};`,
    "const original = self.fetch.bind(self);",
    'self.fetch = (url, init) => String(url).startsWith("idioma:") ? original(modelo, init) : original(url, init);',
    `importScripts(${JSON.stringify(workerUrl)});`,
  ].join("\n");
  const bootUrl = URL.createObjectURL(new Blob([boot], { type: "text/javascript" }));

  return createWorker("por", OEM.LSTM_ONLY, {
    workerPath: bootUrl,
    workerBlobURL: false,
    // A biblioteca só aceita um arquivo se o endereço terminar em "js"; o fragmento é ignorado.
    corePath: `${coreUrl}#core.js`,
    langPath: "idioma:",
    cacheMethod: "none",
    gzip: true,
    logger: (m: { status: string; progress: number }) => {
      if (m.status === "recognizing text") onProgress({ stage: "reading", progress: m.progress });
      else onProgress({ stage: "loading", progress: m.progress });
    },
  });
}

/** Prepara o leitor (só na primeira vez demora: carrega uns 5 MB). */
function worker(): Promise<Worker> {
  if (!current) {
    current = start();
    current.catch(() => {
      current = null;
    });
  }
  return current;
}

export async function readText(
  image: HTMLCanvasElement,
  progress: (p: Progress) => void,
  options: { minLineConfidence?: number; autoCrop?: boolean } = {},
): Promise<{ text: string; confidence: number }> {
  onProgress = progress;
  const w = await worker();
  const target = options.autoCrop ? await cropToText(image) : image;
  const { data } = await w.recognize(target, {}, { text: true, blocks: true });
  const min = options.minLineConfidence ?? 0;
  // Com as posições das linhas dá para separar os parágrafos; sem elas, o texto simples.
  // Linhas de confiança muito baixa são quase sempre sujeira lida no fundo (mesa, sombra).
  const blocks = data.blocks?.map((b) => ({
    paragraphs: b.paragraphs.map((p) => ({
      lines: p.lines
        .filter((l) => l.confidence >= min)
        .map((l) => ({ text: lineText(l.words, l.text), ...l.bbox }))
        .filter((l) => l.text),
    })),
  }));
  return { text: blocks?.length ? layoutText(blocks) : data.text, confidence: data.confidence };
}

export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Valor no percentil `p` (0 a 1) de uma lista. */
function percentile(values: number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.round((sorted.length - 1) * p)))] ?? 0;
}

/**
 * Onde está o texto principal da foto: as linhas longas e confiáveis da mesma coluna. Página
 * vizinha, figura, dedo e mesa ficam de fora. `null` se não der para saber (poucas linhas).
 */
export function mainTextBox(
  lines: { text: string; confidence: number; bbox: Box }[],
  width: number,
  height: number,
): Box | null {
  const good = lines.filter(
    (l) => l.confidence >= 70 && (l.text.match(/\p{L}/gu)?.length ?? 0) >= 12,
  );
  if (good.length < 3) return null;
  // Coluna: a margem esquerda e direita da maioria das linhas (recuos e pedaços da página
  // vizinha grudados em algumas linhas não mudam o percentil).
  const x0 = percentile(
    good.map((l) => l.bbox.x0),
    0.35,
  );
  const x1 = percentile(
    good.map((l) => l.bbox.x1),
    0.7,
  );
  if (x1 - x0 < width * 0.2) return null;
  const inColumn = good.filter((l) => {
    const overlap = Math.min(l.bbox.x1, x1) - Math.max(l.bbox.x0, x0);
    return overlap >= (l.bbox.x1 - l.bbox.x0) * 0.6;
  });
  if (inColumn.length < 3) return null;
  const lineHeight = percentile(
    inColumn.map((l) => l.bbox.y1 - l.bbox.y0),
    0.5,
  );
  const marginX = (x1 - x0) * 0.025;
  return {
    x0: Math.max(0, Math.floor(x0 - marginX)),
    x1: Math.min(width, Math.ceil(x1 + marginX)),
    y0: Math.max(0, Math.floor(Math.min(...inColumn.map((l) => l.bbox.y0)) - lineHeight * 2.5)),
    y1: Math.min(height, Math.ceil(Math.max(...inColumn.map((l) => l.bbox.y1)) + lineHeight * 2.5)),
  };
}

/** Recorta um canvas. */
function crop(canvas: HTMLCanvasElement, box: Box): HTMLCanvasElement {
  const out = document.createElement("canvas");
  out.width = box.x1 - box.x0;
  out.height = box.y1 - box.y0;
  out
    .getContext("2d")
    ?.drawImage(canvas, box.x0, box.y0, out.width, out.height, 0, 0, out.width, out.height);
  return out;
}

/** Cópia reduzida (para a primeira passada, rápida). */
function shrink(
  canvas: HTMLCanvasElement,
  maxSide: number,
): { canvas: HTMLCanvasElement; scale: number } {
  const scale = Math.min(1, maxSide / Math.max(canvas.width, canvas.height));
  if (scale === 1) return { canvas, scale };
  const out = document.createElement("canvas");
  out.width = Math.round(canvas.width * scale);
  out.height = Math.round(canvas.height * scale);
  out.getContext("2d")?.drawImage(canvas, 0, 0, out.width, out.height);
  return { canvas: out, scale };
}

/**
 * Acha o texto principal numa passada rápida e devolve a foto recortada nele (ou a foto
 * inteira, se não achar).
 */
export async function cropToText(image: HTMLCanvasElement): Promise<HTMLCanvasElement> {
  const w = await worker();
  const small = shrink(image, 1300);
  const { data } = await w.recognize(small.canvas, {}, { text: false, blocks: true });
  const lines = (data.blocks ?? []).flatMap((b) =>
    b.paragraphs.flatMap((p) =>
      p.lines.map((l) => ({ text: l.text, confidence: l.confidence, bbox: l.bbox })),
    ),
  );
  const box = mainTextBox(lines, small.canvas.width, small.canvas.height);
  if (!box) return image;
  const s = 1 / small.scale;
  const full = {
    x0: Math.floor(box.x0 * s),
    y0: Math.floor(box.y0 * s),
    x1: Math.min(image.width, Math.ceil(box.x1 * s)),
    y1: Math.min(image.height, Math.ceil(box.y1 * s)),
  };
  // Recorte que quase não muda nada: lê a foto inteira mesmo.
  if ((full.x1 - full.x0) * (full.y1 - full.y0) > image.width * image.height * 0.9) return image;
  return crop(image, full);
}

/**
 * Texto da linha sem as "palavras" que são sujeira: curtas, de confiança baixa e sem cara de
 * palavra (borda da página lida como "|", um "É" grudado na margem). Palavra de verdade com
 * confiança baixa fica: melhor um erro de letra que uma palavra a menos.
 */
export function lineText(words: OcrWord[] | undefined, fallback: string) {
  if (!words?.length) return fallback.trim();
  return mainSegment(words.filter((w) => !isJunkWord(w.text, w.confidence)))
    .map((w) => w.text)
    .join(" ")
    .trim();
}

export interface OcrWord {
  text: string;
  confidence: number;
  bbox?: { x0: number; y0: number; x1: number; y1: number };
}

/**
 * Livro aberto: o Tesseract junta na mesma linha palavras da página vizinha ("ernas. As
 * células…"). Entre duas colunas há um vão muito maior que um espaço; a linha é cortada nos
 * vãos e fica o trecho com mais letras (o texto principal).
 */
export function mainSegment(words: OcrWord[]): OcrWord[] {
  if (words.length < 2 || words.some((w) => !w.bbox)) return words;
  const height =
    words.map((w) => (w.bbox?.y1 ?? 0) - (w.bbox?.y0 ?? 0)).sort((a, b) => a - b)[
      words.length >> 1
    ] ?? 0;
  const segments: OcrWord[][] = [[words[0] as OcrWord]];
  for (let i = 1; i < words.length; i++) {
    const gap = (words[i]?.bbox?.x0 ?? 0) - (words[i - 1]?.bbox?.x1 ?? 0);
    if (height > 0 && gap > height * 2.5) segments.push([]);
    segments.at(-1)?.push(words[i] as OcrWord);
  }
  if (segments.length === 1) return words;
  const letters = (seg: OcrWord[]) => seg.reduce((n, w) => n + w.text.length, 0);
  return segments.reduce((best, seg) => (letters(seg) > letters(best) ? seg : best));
}

export function isJunkWord(text: string, confidence: number): boolean {
  const t = text.trim();
  if (!t) return true;
  if (!/[\p{L}\p{N}]/u.test(t)) return confidence < 60 && !/^[-–—•·*.,;:!?()"'“”]+$/.test(t);
  return (
    t.length <= 2 &&
    confidence < 35 &&
    !/^(a|e|é|o|à|ao|as|os|da|de|do|em|na|no|um|se|ou|já|só|há|eu|tu|me|te|lá|vê|si|mi|x|y|z)$/iu.test(
      t,
    )
  );
}

/** Interrompe uma leitura em andamento (o leitor é recriado na próxima vez). */
export async function cancelReading(): Promise<void> {
  const running = current;
  current = null;
  if (running) await (await running).terminate();
}
