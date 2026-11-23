// Banco de testes do OCR: node bench/rodar.mjs <pasta-de-fotos> <texto-certo.txt> [config.json]
// Cada foto é lida com cada configuração; mostra a taxa de erro por caractere (CER).

import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.join(here, "../../../apps/app/package.json"));
const { chromium } = require("@playwright/test");
const { createServer } = await import(require.resolve("vite"));

const [fotos, certo, configs] = process.argv.slice(2);
const truth = fs.readFileSync(certo, "utf8");
const variants = configs
  ? JSON.parse(fs.readFileSync(configs, "utf8"))
  : { atual: { maxSide: 2400, method: "atual" } };

const norm = (t) => t.normalize("NFC").replace(/\s+/g, " ").trim();
function distance(a, b) {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

const ocrDir = path.join(here, "../../../apps/app/public/builtin-plugins/foto-nota/ocr");
const server = await createServer({
  root: path.join(here, ".."),
  server: { port: 5199, strictPort: true, fs: { allow: ["/"] } },
  logLevel: "error",
  plugins: [
    {
      name: "arquivos",
      configureServer(s) {
        s.middlewares.use((req, res, next) => {
          const [base, file] = req.url.startsWith("/builtin-ocr/")
            ? [ocrDir, req.url.slice(13)]
            : req.url.startsWith("/fotos/")
              ? [fotos, decodeURIComponent(req.url.slice(7))]
              : [];
          if (!base) return next();
          res.end(fs.readFileSync(path.join(base, file)));
        });
      },
    },
  ],
});
await server.listen();
const browser = await chromium.launch();
const page = await browser.newPage();
await page.goto("http://localhost:5199/bench/index.html");
await page.waitForFunction(() => typeof window.ler === "function");

const files = fs
  .readdirSync(fotos)
  .filter((f) => /\.(jpe?g|png)$/i.test(f) && !f.startsWith("prev"))
  .sort();
const t = norm(truth);
const table = {};
for (const [name, options] of Object.entries(variants)) {
  table[name] = {};
  for (const file of files) {
    const r = await page.evaluate(([u, o]) => window.ler(u, o), [`/fotos/${file}`, options]);
    const out = norm(r.text);
    table[name][file.replace(/\.\w+$/, "")] =
      `${((distance(out, t) / t.length) * 100).toFixed(1)}%`;
    if (process.env.MOSTRAR) fs.writeFileSync(`/tmp/ocr-${name}-${file}.txt`, r.text);
    process.stderr.write(".");
  }
}
process.stderr.write("\n");
console.table(table);
await browser.close();
await server.close();
