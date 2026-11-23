import { drawPhoto, type Photo } from "./image";

/*
 * Preparo da foto antes da leitura. Foto de verdade tem luz desigual (sombra da mão, canto
 * escuro), papel amarelado e pouco contraste; o Tesseract lê bem texto escuro em fundo branco
 * uniforme. O preparo "fundo" estima a cor do papel em cada região (o mais claro da vizinhança)
 * e divide a foto por ela: a sombra some e o papel fica branco por igual.
 */

export interface PrepOptions {
  /** Lado maior da imagem lida, em pixels. */
  maxSide: number;
  /** "atual": cinza com um pouco de contraste. "fundo": tira sombra e luz desigual. */
  method: "atual" | "fundo";
  /** Linhas com confiança menor que esta (0 a 100) são descartadas (sujeira lida no fundo). */
  minLineConfidence?: number;
  /** Lê só a região do texto principal (acha numa passada rápida antes). */
  autoCrop?: boolean;
}

export const DEFAULT_PREP: PrepOptions = { maxSide: 2400, method: "fundo", minLineConfidence: 0 };

/** Cinza (luminância) de uma imagem RGBA. */
export function toGray(rgba: Uint8ClampedArray, length: number): Uint8Array {
  const gray = new Uint8Array(length);
  for (let i = 0, j = 0; i < length; i++, j += 4) {
    gray[i] = ((rgba[j] ?? 0) * 77 + (rgba[j + 1] ?? 0) * 150 + (rgba[j + 2] ?? 0) * 29) >> 8;
  }
  return gray;
}

/**
 * Tira a luz desigual: divide cada pixel pela cor do papel ao redor e estica o contraste.
 * `block` é o tamanho da vizinhança (precisa ser maior que a grossura das letras).
 */
export function flattenBackground(gray: Uint8Array, width: number, height: number, block: number) {
  // 1) O mais claro de cada bloco (o papel, já que as letras são finas e escuras).
  const bw = Math.ceil(width / block);
  const bh = Math.ceil(height / block);
  const small = new Float32Array(bw * bh);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    const by = Math.floor(y / block) * bw;
    for (let x = 0; x < width; x++) {
      const v = gray[row + x] as number;
      const k = by + Math.floor(x / block);
      if (v > (small[k] as number)) small[k] = v;
    }
  }
  // 2) Alisa o mapa (o mais claro dos vizinhos e depois a média), para blocos que caíram
  //    inteiros num título em negrito não virarem "papel escuro".
  const pass = (src: Float32Array, radius: number, op: "max" | "mean") => {
    const out = new Float32Array(src.length);
    for (let y = 0; y < bh; y++) {
      for (let x = 0; x < bw; x++) {
        let acc = op === "max" ? 0 : 0;
        let n = 0;
        for (let dy = -radius; dy <= radius; dy++) {
          const yy = Math.min(bh - 1, Math.max(0, y + dy));
          for (let dx = -radius; dx <= radius; dx++) {
            const xx = Math.min(bw - 1, Math.max(0, x + dx));
            const v = src[yy * bw + xx] as number;
            if (op === "max") acc = Math.max(acc, v);
            else acc += v;
            n++;
          }
        }
        out[y * bw + x] = op === "max" ? acc : acc / n;
      }
    }
    return out;
  };
  const background = pass(pass(small, 1, "max"), 2, "mean");

  // 3) Divide pelo fundo (interpolado entre os blocos): papel vira 255.
  const out = new Uint8Array(gray.length);
  const histogram = new Uint32Array(256);
  for (let y = 0; y < height; y++) {
    const fy = Math.min(bh - 1, Math.max(0, (y + 0.5) / block - 0.5));
    const y0 = Math.floor(fy);
    const y1 = Math.min(bh - 1, y0 + 1);
    const ty = fy - y0;
    for (let x = 0; x < width; x++) {
      const fx = Math.min(bw - 1, Math.max(0, (x + 0.5) / block - 0.5));
      const x0 = Math.floor(fx);
      const x1 = Math.min(bw - 1, x0 + 1);
      const tx = fx - x0;
      const top =
        (background[y0 * bw + x0] as number) * (1 - tx) + (background[y0 * bw + x1] as number) * tx;
      const bottom =
        (background[y1 * bw + x0] as number) * (1 - tx) + (background[y1 * bw + x1] as number) * tx;
      const bg = Math.max(16, top * (1 - ty) + bottom * ty);
      const v = Math.min(255, Math.round(((gray[y * width + x] as number) / bg) * 255));
      out[y * width + x] = v;
      histogram[v] = (histogram[v] as number) + 1;
    }
  }

  // 4) Estica o contraste: o 1% mais escuro vira preto.
  let dark = 0;
  for (let count = 0, target = gray.length * 0.01; dark < 255; dark++) {
    count += histogram[dark] as number;
    if (count >= target) break;
  }
  const scale = 255 / Math.max(1, 255 - dark);
  for (let i = 0; i < out.length; i++) {
    out[i] = Math.max(0, Math.min(255, Math.round(((out[i] as number) - dark) * scale)));
  }
  return out;
}

/** Desenha a foto pronta para a leitura. */
export async function preparePhoto(
  photo: Pick<Photo, "file" | "rotation">,
  options: PrepOptions = DEFAULT_PREP,
): Promise<HTMLCanvasElement> {
  if (options.method === "atual") return drawPhoto(photo, options.maxSide, true);
  const canvas = await drawPhoto(photo, options.maxSide);
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("Canvas indisponível.");
  const { width, height } = canvas;
  const image = ctx.getImageData(0, 0, width, height);
  const gray = toGray(image.data, width * height);
  const block = Math.max(8, Math.round(Math.max(width, height) / 100));
  const flat = flattenBackground(gray, width, height, block);
  for (let i = 0, j = 0; i < flat.length; i++, j += 4) {
    const v = flat[i] as number;
    image.data[j] = v;
    image.data[j + 1] = v;
    image.data[j + 2] = v;
    image.data[j + 3] = 255;
  }
  ctx.putImageData(image, 0, 0);
  return canvas;
}
