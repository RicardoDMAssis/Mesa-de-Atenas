import { expect, test } from "@playwright/test";
import { accept, configure, fakeGemini } from "./ajuda/ia";

/*
 * Provas: criar à mão (múltipla escolha e dissertativa), fazer, entregar, corrigir a
 * dissertativa e ver a nota. Teste básico; as regras ficam nos testes de core e db.
 */

test("provas: criar, fazer, entregar e corrigir", async ({ page }) => {
  await page.goto("/provas");
  await page.getByRole("button", { name: "Nova prova" }).click();
  await page.getByRole("button", { name: /^Em branco/ }).click();
  await page.getByLabel("Título").fill("Geografia");
  await page.getByRole("button", { name: "Criar prova" }).click();
  await expect(page.getByRole("heading", { name: "Geografia" })).toBeVisible();

  // Múltipla escolha.
  await page.getByRole("button", { name: "Questão", exact: true }).click();
  await page.getByLabel("Enunciado", { exact: true }).fill("Capital da França?");
  for (const [l, text] of [
    ["A", "Paris"],
    ["B", "Roma"],
    ["C", "Lisboa"],
    ["D", "Madri"],
  ]) {
    await page.getByLabel(`Alternativa ${l}`, { exact: true }).fill(text as string);
  }
  await page.getByLabel("Alternativa A é a correta").check();
  await page.getByRole("button", { name: "Salvar questão" }).click();

  // Dissertativa.
  await page.getByRole("button", { name: "Questão", exact: true }).click();
  await page.getByRole("radio", { name: "Dissertativa" }).click();
  await page.getByLabel("Enunciado", { exact: true }).fill("Explique a fotossíntese.");
  await page.getByLabel("Resposta esperada").fill("Luz, água e CO2 viram glicose e oxigênio.");
  await page.getByRole("button", { name: "Salvar questão" }).click();
  await expect(page.getByRole("list", { name: "Questões" }).getByRole("listitem")).toHaveCount(2);

  // Fazer a prova.
  await page.getByRole("button", { name: "Começar" }).click();
  await expect(page.getByTestId("exam-position")).toHaveText("Questão 1 de 2");
  await page.getByRole("radio", { name: /Paris/ }).click();
  await page.getByRole("button", { name: "Próxima questão" }).click();
  await page.getByLabel("Sua resposta").fill("A planta usa luz para fazer glicose.");
  await page.getByRole("button", { name: "Entregar", exact: true }).click();
  await page
    .getByRole("dialog", { name: "Entregar a prova?" })
    .getByRole("button", { name: "Entregar" })
    .click();

  // Resultado: dissertativa espera correção; marcada como parcial, a nota fecha.
  await expect(page.getByTestId("exam-grade")).toHaveText("5/10");
  await page.getByRole("button", { name: "Parcial", exact: true }).click();
  await expect(page.getByTestId("exam-grade")).toHaveText("7,5/10");

  // A prova aparece na lista com a última nota.
  await page.goto("/provas");
  await expect(page.getByRole("list", { name: "Provas" })).toContainText("7,5");
});

test("provas: editar a prova e acrescentar questões com IA", async ({ page }) => {
  const sent = await fakeGemini(page);
  await configure(page);

  await page.goto("/provas");
  await page.getByRole("button", { name: "Nova prova" }).click();
  await page.getByRole("button", { name: /^Em branco/ }).click();
  await page.getByLabel("Título").fill("Biologia");
  await page.getByRole("button", { name: "Criar prova" }).click();
  await expect(page.getByRole("heading", { name: "Biologia" })).toBeVisible();

  // Editar o que foi definido ao criar: título, tempo e embaralhar.
  await page.getByRole("button", { name: "Editar a prova" }).click();
  const edit = page.getByRole("dialog", { name: "Editar a prova" });
  await edit.getByLabel("Título").fill("Biologia celular");
  await edit.getByLabel("Tempo (minutos)").fill("20");
  await edit.getByLabel("Embaralhar as alternativas").check();
  await edit.getByRole("button", { name: "Salvar" }).click();
  await expect(page.getByRole("heading", { name: "Biologia celular" })).toBeVisible();
  await expect(page.getByText(/20 min · embaralhada/)).toBeVisible();

  // Uma questão à mão.
  await page.getByRole("button", { name: "Questão", exact: true }).click();
  await page.getByRole("radio", { name: "Dissertativa" }).click();
  await page.getByLabel("Enunciado", { exact: true }).fill("O que faz a mitocôndria?");
  await page.getByLabel("Resposta esperada").fill("Respiração celular.");
  await page.getByRole("button", { name: "Salvar questão" }).click();

  // Mais uma com IA, sobre um tema; a IA fica sabendo das que já existem.
  await page.getByRole("button", { name: "Gerar com IA" }).click();
  const gen = page.getByRole("dialog", { name: "Acrescentar questões com IA" });
  await expect(gen.getByLabel("Título")).toHaveCount(0);
  await gen.getByLabel("De onde vêm as questões").selectOption("theme");
  await gen.getByLabel("Tema").fill("Organelas");
  await gen.getByRole("spinbutton", { name: "Questões" }).fill("1");
  await gen.getByRole("button", { name: "Gerar questões" }).click();
  await accept(page, "Gerar questões com IA");
  await page
    .getByRole("dialog", { name: "Confira as questões" })
    .getByRole("button", { name: "Acrescentar 1 questão" })
    .click();
  await expect(page.getByText("1 questão acrescentada à prova.")).toBeVisible();
  expect(sent.at(-1)?.user).toContain("O que faz a mitocôndria?");

  const questions = page.getByRole("list", { name: "Questões" }).getByRole("listitem");
  await expect(questions).toHaveCount(2);
  await expect(questions.nth(1)).toContainText("Onde ocorre a fotossíntese?");
  await expect(page.getByRole("heading", { name: "Biologia celular" })).toBeVisible();
});
