/*
 * Banco de testes da leitura de fotos (só desenvolvimento): roda o mesmo caminho do plugin
 * (preparo da imagem → Tesseract → arrumação do texto) numa foto e devolve o texto final.
 */
import { tidyOcrText } from "../src/cleanup";
import { readText, setFileReader } from "../src/ocr";
import { type PrepOptions, preparePhoto } from "../src/prepare";

const OCR = "/builtin-ocr/";
setFileReader(async (path) => (await fetch(OCR + path.replace(/^ocr\//, ""))).arrayBuffer());

declare global {
  interface Window {
    ler: (
      url: string,
      options: PrepOptions,
    ) => Promise<{ text: string; confidence: number; ms: number }>;
  }
}

window.ler = async (url, options) => {
  const blob = await (await fetch(url)).blob();
  const t = performance.now();
  const canvas = await preparePhoto({ file: blob, rotation: 0 }, options);
  const result = await readText(canvas, () => {}, options);
  return {
    text: tidyOcrText(result.text),
    confidence: result.confidence,
    ms: Math.round(performance.now() - t),
  };
};
