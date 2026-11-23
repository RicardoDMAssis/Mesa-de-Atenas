import { copyFileSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vitest/config";

const require = createRequire(import.meta.url);
/** Os mesmos de `FONT_FILES` (src/fonts.ts). */
const FONTS = [
  "DejaVuSans.ttf",
  "DejaVuSans-Bold.ttf",
  "DejaVuSans-Oblique.ttf",
  "DejaVuSans-BoldOblique.ttf",
  "DejaVuSansMono.ttf",
];
const outDir = fileURLToPath(
  new URL("../../apps/app/public/builtin-plugins/exportar-nota", import.meta.url),
);
const empty = fileURLToPath(new URL("./src/empty.ts", import.meta.url));

/** Copia a fonte DejaVu (licença livre) para `fonts/`: o PDF sai certo sem internet. */
function copyFonts(): Plugin {
  return {
    name: "copiar-fontes",
    apply: "build",
    closeBundle() {
      const from = join(dirname(require.resolve("dejavu-fonts-ttf/package.json")), "ttf");
      const dest = join(outDir, "fonts");
      mkdirSync(dest, { recursive: true });
      for (const file of FONTS) copyFileSync(join(from, file), join(dest, file));
      copyFileSync(
        join(dirname(require.resolve("dejavu-fonts-ttf/package.json")), "LICENSE"),
        join(dest, "LICENSE-DejaVu.txt"),
      );
    },
  };
}

/*
 * Gera o plugin no formato que o app carrega: uma pasta com manifest.json, index.html
 * e um arquivo por <script>/<link> (sem divisão de código), com caminhos relativos.
 */
export default defineConfig({
  base: "./",
  plugins: [copyFonts()],
  // O jsPDF carrega estes só para `.html()` e SVG, que o plugin não usa: ficam de fora do pacote.
  resolve: { alias: { html2canvas: empty, dompurify: empty, canvg: empty } },
  build: {
    outDir,
    emptyOutDir: true,
    modulePreload: false,
    assetsInlineLimit: 0,
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
});
