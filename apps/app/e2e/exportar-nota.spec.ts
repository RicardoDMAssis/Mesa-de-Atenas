import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

/*
 * Plugin "Exportar nota": gera DOCX ou PDF da nota aberta, no aparelho. Abre pelo menu
 * "Ações da nota" (comando "palette" do plugin) e o arquivo vem como download.
 */
test("Exportar nota: DOCX e PDF pelo menu da nota", async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto("/plugins");
  await page.getByRole("switch", { name: "Ativar Exportar nota" }).click();
  await page.getByRole("button", { name: "Permitir e ativar" }).click();

  await page.goto("/notas");
  await page.getByRole("button", { name: "Nova nota" }).click();
  await page.getByLabel("Título da nota").fill("Divisão celular");
  const editor = page.getByLabel("Conteúdo da nota");
  await editor.click();
  await editor.pressSequentially("## Fases\n- prófase\nmetáfase\n\n\nΔ de cromossomos → 2n");
  await expect(page.getByTestId("save-status")).toHaveText("Salvo");

  await page.getByRole("button", { name: "Ações da nota" }).click();
  await page.getByRole("menuitem", { name: "Exportar como DOCX ou PDF" }).click();
  const plugin = page.frameLocator('iframe[title="Exportar nota"]');
  await expect(plugin.getByText("Nota: Divisão celular")).toBeVisible();

  const [docx] = await Promise.all([
    page.waitForEvent("download"),
    plugin.getByRole("button", { name: "Word (DOCX)" }).click(),
  ]);
  expect(docx.suggestedFilename()).toBe("Divisão celular.docx");
  const zip = readFileSync(await docx.path());
  expect(zip.subarray(0, 2).toString()).toBe("PK");
  expect(zip.toString("latin1")).toContain("word/document.xml");
  await expect(plugin.getByRole("status")).toHaveText("Pronto: Divisão celular.docx");

  const [pdf] = await Promise.all([
    page.waitForEvent("download"),
    plugin.getByRole("button", { name: "PDF" }).click(),
  ]);
  expect(pdf.suggestedFilename()).toBe("Divisão celular.pdf");
  const bytes = readFileSync(await pdf.path());
  expect(bytes.subarray(0, 5).toString()).toBe("%PDF-");
  expect(bytes.toString("latin1")).toContain("DejaVu");
  await expect(plugin.getByRole("status")).toHaveText("Pronto: Divisão celular.pdf");
});
