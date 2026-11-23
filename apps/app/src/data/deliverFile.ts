import { Capacitor } from "@capacitor/core";
import { Directory, Filesystem } from "@capacitor/filesystem";
import { Share } from "@capacitor/share";

/** Bytes → base64 (o Filesystem do Capacitor grava binário assim), em pedaços. */
async function toBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

/** Nome seguro para o sistema de arquivos (sem barras nem caracteres reservados). */
export function safeFileName(name: string): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: tira/procura caracteres de controle
  return name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "_").trim() || "arquivo";
}

/**
 * Entrega um arquivo ao usuário: download no navegador/computador; no Android, grava no cache
 * do app e abre "Compartilhar" (salvar em Arquivos, Drive, WhatsApp…). O link com `download`
 * não funciona dentro do WebView do Android.
 */
export async function deliverFile(blob: Blob, name: string): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    const path = `exportados/${safeFileName(name)}`;
    const { uri } = await Filesystem.writeFile({
      path,
      data: await toBase64(blob),
      directory: Directory.Cache,
      recursive: true,
    });
    try {
      await Share.share({ title: name, files: [uri], dialogTitle: "Salvar ou enviar" });
    } catch (error) {
      // Fechar a folha de compartilhar sem escolher nada não é erro.
      if (!/cancel/i.test(String((error as Error)?.message ?? error))) throw error;
    }
    return;
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
