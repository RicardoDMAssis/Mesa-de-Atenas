import { app, PluginError } from "@estudarella/plugin-sdk";
import { fileNameFor, toBlocks } from "./blocks";
import { buildDocx } from "./docx";
import { FONT_FILES, type PdfFonts } from "./fonts";

/*
 * Exportar nota: gera um DOCX ou PDF da nota aberta, no próprio aparelho, e entrega o arquivo
 * (download no computador, "Compartilhar" no Android). O arquivo não fica guardado no plugin.
 */

const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const TITLE_KEY = "incluirTitulo";

const root = document.getElementById("app") as HTMLElement;

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

/** Binário → "binary string" (o formato de fonte que o jsPDF guarda). */
function binaryString(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let out = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return out;
}

let fonts: Promise<PdfFonts> | null = null;
/** A fonte só é lida na primeira exportação em PDF (são ~3 MB). */
function loadFonts(): Promise<PdfFonts> {
  fonts ??= (async () => {
    const entries = await Promise.all(
      (Object.entries(FONT_FILES) as [keyof PdfFonts, string][]).map(
        async ([key, file]) => [key, binaryString(await app.files.read(`fonts/${file}`))] as const,
      ),
    );
    return Object.fromEntries(entries) as unknown as PdfFonts;
  })();
  fonts.catch(() => {
    fonts = null;
  });
  return fonts;
}

async function main() {
  await app.ready();

  const noteName = el("p", { className: "note-name" });
  const includeTitle = el("input", { type: "checkbox", id: "incluir-titulo" });
  includeTitle.checked = (await app.storage.get<boolean>(TITLE_KEY).catch(() => null)) ?? true;
  includeTitle.onchange = () => void app.storage.set(TITLE_KEY, includeTitle.checked);

  const docxButton = el("button", { className: "primary", type: "button" }, "Word (DOCX)");
  const pdfButton = el("button", { className: "primary", type: "button" }, "PDF");
  const status = el("p", { className: "muted small" });
  status.setAttribute("role", "status");

  root.replaceChildren(
    el("h1", {}, "Exportar nota"),
    noteName,
    el(
      "label",
      { className: "check" },
      includeTitle,
      el("span", {}, "Pôr o título da nota no topo do arquivo"),
    ),
    el("div", { className: "actions" }, docxButton, pdfButton),
    status,
    el(
      "p",
      { className: "muted small" },
      "Títulos, listas, negrito, itálico, citações e links vão para o arquivo. Blocos de plugins (como modelos 3D) aparecem só pelo nome.",
    ),
  );

  const refresh = async () => {
    const note = await app.notes.getCurrent();
    noteName.textContent = note
      ? `Nota: ${note.title.trim() || "Sem título"}`
      : "Abra uma nota para exportar.";
    docxButton.disabled = pdfButton.disabled = !note;
  };
  await refresh();
  app.on("context.changed", () => void refresh());

  const exportAs = async (kind: "docx" | "pdf") => {
    docxButton.disabled = pdfButton.disabled = true;
    status.textContent = kind === "pdf" ? "Gerando o PDF…" : "Gerando o arquivo do Word…";
    try {
      const note = await app.notes.getCurrent();
      if (!note) {
        status.textContent = "Abra uma nota para exportar.";
        return;
      }
      const blocks = toBlocks(note.content);
      const title = note.title.trim() || "Sem título";
      const options = { includeTitle: includeTitle.checked };
      let data: ArrayBuffer;
      if (kind === "pdf") {
        // O jsPDF só é carregado quando precisa (é a parte mais pesada do plugin).
        const [{ buildPdf }, loaded] = await Promise.all([import("./pdf"), loadFonts()]);
        data = buildPdf(title, blocks, options, loaded);
      } else data = buildDocx(title, blocks, options);

      const name = fileNameFor(note.title, kind);
      const { fileId } = await app.storage.saveFile({
        name,
        mime: kind === "pdf" ? "application/pdf" : DOCX_MIME,
        data,
      });
      try {
        await app.storage.exportFile(fileId);
      } finally {
        // O arquivo já foi entregue: não ocupa o espaço do plugin.
        await app.storage.deleteFile(fileId).catch(() => {});
      }
      status.textContent = `Pronto: ${name}`;
    } catch (error) {
      console.error("[exportar-nota]", error);
      status.textContent =
        error instanceof PluginError
          ? `Não foi possível exportar: ${error.message}`
          : "Não foi possível gerar o arquivo. Tente de novo.";
    } finally {
      await refresh().catch(() => {});
    }
  };

  docxButton.onclick = () => void exportAs("docx");
  pdfButton.onclick = () => void exportAs("pdf");
}

void main();
