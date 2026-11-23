// Gera "fotos" realistas de uma página impressa em bench/fotos/: luz desigual, sombra,
// inclinação, fundo de mesa, livro aberto (página vizinha, marca-texto, dedo), ruído e JPEG.
// Uso: node bench/gerar.mjs
import fs from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(new URL("../../../apps/app/package.json", import.meta.url));
const { chromium } = require("@playwright/test");
const texto = fs.readFileSync(new URL("./texto-certo.txt", import.meta.url), "utf8").trim();
const [titulo, ...resto] = texto.split(/\n\n/);
const paras = resto.slice(0, -1);
const html = (
  v,
) => `<!doctype html><html><body style="margin:0;width:1000px;height:1333px;overflow:hidden;
  background:${v.fundo};display:grid;place-items:center">
  <div style="perspective:1400px;position:relative">${v.extra ?? ""}
  <div style="width:760px;padding:56px 64px;background:#f4f0e6;color:#1b1b1b;font:19px/1.45 Georgia,'Times New Roman',serif;
    text-align:justify;hyphens:auto;transform:${v.transf};box-shadow:0 10px 30px rgba(0,0,0,.35);filter:${v.filtro};position:relative">
    <p style="font-weight:bold;font-size:24px;margin:0 0 18px">${titulo}</p>
    ${paras.map((p) => `<p style="margin:0 0 12px;text-indent:28px" lang="pt">${v.marca ? v.marca(p) : p}</p>`).join("")}
    <p style="text-align:center;font-size:14px;margin-top:20px">47</p>
    <div style="position:absolute;inset:0;background:${v.luz};pointer-events:none"></div>
  </div></div>
  <svg style="position:fixed;inset:0;width:100%;height:100%;opacity:${v.ruido};mix-blend-mode:multiply;pointer-events:none">
    <filter id="n"><feTurbulence type="fractalNoise" baseFrequency="1.6" numOctaves="2" seed="${v.seed}"/><feColorMatrix type="saturate" values="0"/></filter>
    <rect width="100%" height="100%" filter="url(#n)"/></svg>
  </body></html>`;
const madeira = "repeating-linear-gradient(87deg,#8a5a33 0 9px,#7b4e2b 9px 15px,#94643b 15px 26px)";
const vizinha = `<div style="position:absolute;left:-560px;top:-30px;width:520px;height:1050px;background:#efe9dc;transform:rotate(-2deg);padding:40px;color:#222;font:17px/1.4 Georgia,serif;overflow:hidden;filter:blur(.6px)">
   ${"Os tecidos epiteliais revestem a superfície do corpo e as cavidades internas. ".repeat(14)}
   <div style="margin-top:16px;height:240px;background:linear-gradient(135deg,#b84,#468 60%,#9c6);border-radius:8px"></div></div>
  <div style="position:absolute;right:-90px;bottom:120px;width:120px;height:260px;background:#d9a77f;border-radius:60px 60px 30px 30px;transform:rotate(-25deg);z-index:5;box-shadow:0 4px 10px rgba(0,0,0,.4)"></div>`;
const variantes = {
  "1-boa-luz": {
    fundo: "#ddd",
    transf: "rotate(0.6deg)",
    filtro: "none",
    luz: "none",
    ruido: 0.08,
    seed: 1,
  },
  "2-sombra": {
    fundo: madeira,
    transf: "rotate(-1.5deg)",
    filtro: "none",
    luz: "linear-gradient(115deg, rgba(0,0,0,0) 30%, rgba(40,30,20,.55) 85%)",
    ruido: 0.15,
    seed: 2,
  },
  "3-inclinada": {
    fundo: madeira,
    transf: "rotateX(14deg) rotateZ(-3deg) scale(.92)",
    filtro: "none",
    luz: "radial-gradient(circle at 30% 20%, rgba(255,255,240,.15), rgba(30,25,15,.35))",
    ruido: 0.15,
    seed: 3,
  },
  "4-pouca-luz": {
    fundo: "#3d342c",
    transf: "rotateX(8deg) rotateY(-6deg) rotateZ(2deg) scale(.95)",
    filtro: "blur(0.9px) brightness(.62) contrast(.85)",
    luz: "linear-gradient(200deg, rgba(0,0,0,0) 20%, rgba(20,15,10,.5))",
    ruido: 0.28,
    seed: 4,
  },
  "5-longe": {
    fundo: madeira,
    transf: "rotate(4deg) scale(.62)",
    filtro: "blur(0.5px)",
    luz: "linear-gradient(90deg, rgba(0,0,0,.25), rgba(0,0,0,0) 50%, rgba(0,0,0,.2))",
    ruido: 0.18,
    seed: 5,
  },
  "6-livro-aberto": {
    fundo: madeira,
    extra: vizinha,
    transf: "rotate(1.5deg) scale(.82) translateX(120px)",
    filtro: "none",
    luz: "linear-gradient(90deg, rgba(30,20,10,.45), rgba(0,0,0,0) 25%)",
    ruido: 0.15,
    seed: 6,
    marca: (p) =>
      p
        .replace(
          "As mitocôndrias realizam a respiração celular",
          '<span style="background:rgba(255,235,0,.55)">$&</span>',
        )
        .replace(
          "membrana dupla chamada carioteca",
          '<span style="background:rgba(120,255,120,.5)">$&</span>',
        ),
  },
};
const browser = await chromium.launch();
const page = await browser.newPage({
  viewport: { width: 1000, height: 1333 },
  deviceScaleFactor: 3,
});
for (const [nome, v] of Object.entries(variantes)) {
  await page.setContent(html(v));
  await page.screenshot({
    path: new URL(`./fotos/${nome}.jpg`, import.meta.url).pathname,
    type: "jpeg",
    quality: 72,
  });
}
await browser.close();
console.log(Object.keys(variantes).join(" "));
