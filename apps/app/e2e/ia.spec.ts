import { expect, test } from "@playwright/test";
import { accept, configure, fakeGemini, KEY, KEY2 } from "./ajuda/ia";

/*
 * IA com a chave do próprio usuário (Fase 5): configurar, gerar cards de uma nota, explicar a
 * resposta na revisão, conversar com o mascote (e criar nota) e "Ler com IA" no Foto para nota.
 * O Gemini é simulado; o teste confere o que é enviado (chave, imagem) e o que não é.
 */

test("IA: cards de uma nota, explicação na revisão e conversa com o mascote", async ({ page }) => {
  const sent = await fakeGemini(page);
  await configure(page);
  // A chave fica só no armazenamento local do app.
  expect(await page.evaluate(() => localStorage.getItem("estudarella:ia"))).toContain(KEY);

  // Nota → "Gerar cards com IA" → aviso do que é enviado → tela de confirmação dos cards.
  await page.goto("/notas");
  await page.getByRole("button", { name: "Nova nota" }).click();
  await page.getByLabel("Título da nota").fill("Citologia");
  await page.getByLabel("Conteúdo da nota").click();
  await page
    .getByLabel("Conteúdo da nota")
    .pressSequentially("A mitocôndria faz a respiração celular. O ribossomo fabrica proteínas.");
  await expect(page.getByTestId("save-status")).toHaveText("Salvo");
  await page.getByRole("button", { name: "Ações da nota" }).click();
  await page.getByRole("menuitem", { name: "Gerar cards com IA" }).click();
  await expect(page.getByText(/o título e o texto desta nota/)).toBeVisible();
  await accept(page, "Gerar cards com IA");
  const batch = page.getByRole("dialog", { name: "Criar 2 cards" });
  await expect(batch.getByText("Sugeridos por IA do Estudarella", { exact: false })).toBeVisible();
  await batch.getByRole("button", { name: "Criar 2 cards" }).click();
  await expect(page.getByText("2 cards criados.")).toBeVisible();
  expect(sent.at(-1)?.user).toContain("O ribossomo fabrica proteínas.");

  // Revisão: "Explicar com IA" depois de mostrar a resposta.
  await page.goto("/estudar");
  await page.getByRole("button", { name: "Mostrar resposta" }).click();
  await page.getByRole("button", { name: "Explicar com IA" }).click();
  await accept(page, "Explicar com IA");
  await expect(page.getByRole("region", { name: "Explicação da IA" })).toContainText(
    /usina da célula/,
  );

  // Mascote: pela nota, com a nota aberta incluída; pedido de nota vira a tela "Criar nota".
  await page.goto("/notas");
  await page.getByText("Citologia").first().click();
  await page.getByRole("button", { name: "Ações da nota" }).click();
  await page.getByRole("menuitem", { name: "Perguntar à IA sobre esta nota" }).click();
  const chat = page.getByTestId("mascot-chat");
  await expect(chat.getByLabel(/Incluir a nota aberta \(Citologia\)/)).toBeChecked();
  await chat.getByRole("textbox").fill("Qual a diferença entre mitose e meiose?");
  await chat.getByRole("button", { name: "Enviar" }).click();
  await accept(page, "Conversar com Estudarella");
  await expect(chat.getByText(/Mitose gera duas células iguais/)).toBeVisible();
  expect(sent.at(-1)?.system).toContain("A mitocôndria faz a respiração celular");

  // Sem a nota marcada, ela não vai junto.
  await chat.getByLabel(/Incluir a nota aberta/).uncheck();
  await chat.getByRole("textbox").fill("Faça uma nota sobre mitose");
  await chat.getByRole("textbox").press("Enter");
  await expect(chat.getByText("Preparei a nota.", { exact: false })).toBeVisible();
  expect(sent.at(-1)?.system).not.toContain("A mitocôndria faz a respiração celular");
  await chat.getByRole("button", { name: "Criar nota" }).click();
  const create = page.getByRole("dialog", { name: "Criar nota" });
  await expect(create.getByLabel("Título")).toHaveValue("Mitose");
  await create.getByRole("button", { name: "Criar nota" }).click();
  await expect(page).toHaveURL(/\/notas\//);
  await expect(page.getByLabel("Título da nota")).toHaveValue("Mitose");
  await expect(page.locator(".ProseMirror li")).toHaveCount(4);

  // Apagar a chave tira a IA de cena.
  await page.goto("/ajustes");
  await page.getByRole("button", { name: "Apagar chave" }).click();
  expect(await page.evaluate(() => localStorage.getItem("estudarella:ia"))).not.toContain(KEY);
});

test("IA: Foto para nota lê com IA (a foto vai junto, com o modelo de imagens)", async ({
  page,
}) => {
  const sent = await fakeGemini(page);
  await configure(page);

  await page.goto("/plugins");
  await page.getByRole("switch", { name: "Ativar Foto para nota" }).click();
  await expect(page.getByText("Usar a inteligência artificial do app")).toBeVisible();
  await page.getByRole("button", { name: "Permitir e ativar" }).click();
  await page.goto("/plugins/foto-nota");

  const plugin = page.frameLocator('iframe[title="Foto para nota"]');
  // Uma "foto" qualquer: a IA simulada não olha o conteúdo.
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
    "base64",
  );
  await plugin
    .getByLabel("Escolher fotos")
    .setInputFiles({ name: "caderno.png", mimeType: "image/png", buffer: png });
  await plugin.getByRole("button", { name: "Ler com IA" }).click();
  await expect(page.getByText(/a imagem que você escolheu no plugin/)).toBeVisible();
  await accept(page, "Foto para nota quer usar a IA");

  await expect(plugin.getByRole("heading", { name: "Confira o texto" })).toBeVisible();
  await expect(plugin.getByLabel("Título")).toHaveValue("Anotações de aula");
  await expect(plugin.getByLabel("Texto lido")).toHaveValue(
    /fotossíntese acontece nos cloroplastos/,
  );
  await expect(plugin.getByText("Lido com IA.", { exact: false })).toBeVisible();
  const last = sent.at(-1);
  expect(last?.hasImage).toBe(true);
  expect(last?.system).toContain("transcreve fotos");
});

test("IA: sem chave, as funções explicam como configurar", async ({ page }) => {
  await page.goto("/notas");
  await page.getByRole("button", { name: "Nova nota" }).click();
  await page.getByLabel("Título da nota").fill("Sem IA");
  await page.getByLabel("Conteúdo da nota").click();
  await page.getByLabel("Conteúdo da nota").pressSequentially("Texto.");
  await page.getByRole("button", { name: "Ações da nota" }).click();
  await page.getByRole("menuitem", { name: "Gerar cards com IA" }).click();
  await expect(page.getByText(/A IA não está configurada/)).toBeVisible();
  await page.getByRole("button", { name: "Fechar" }).click();
  await page.getByRole("button", { name: "Ações da nota" }).click();
  await page.getByRole("menuitem", { name: "Perguntar à IA sobre esta nota" }).click();
  await expect(
    page.getByTestId("mascot-chat").getByText(/conecte uma IA em Ajustes/),
  ).toBeVisible();
});

test("IA: com duas IAs, quando a primeira falha dá para passar para a próxima", async ({
  page,
}) => {
  const fail = new Set<string>();
  const sent = await fakeGemini(page, { fail });
  await configure(page);

  // Segunda IA do mesmo provedor, com outra chave.
  await page.getByRole("button", { name: "Adicionar outra IA" }).click();
  await expect(page.getByRole("region", { name: "IA 2" })).toBeVisible();
  await page.getByLabel("Chave de API").fill(KEY2);
  await page.getByRole("button", { name: "Conferir chave e modelos" }).click();
  await expect(page.getByText(/Chave aceita/)).toBeVisible();
  await expect(page.getByLabel("Quando uma IA falhar")).toHaveValue("ask");
  const list = page.getByRole("list", { name: "Suas IAs" });
  await expect(list.getByText("Pronta")).toHaveCount(2);

  // A primeira chega no limite.
  fail.add(KEY);
  await page.goto("/notas");
  await page.getByRole("button", { name: "Nova nota" }).click();
  await page.getByLabel("Título da nota").fill("Citologia");
  await page.getByLabel("Conteúdo da nota").click();
  await page.getByLabel("Conteúdo da nota").pressSequentially("A mitocôndria faz a respiração.");
  await expect(page.getByTestId("save-status")).toHaveText("Salvo");
  await page.getByRole("button", { name: "Ações da nota" }).click();
  await page.getByRole("menuitem", { name: "Gerar cards com IA" }).click();
  await accept(page, "Gerar cards com IA");

  const ask = page.getByRole("dialog", { name: "A IA não respondeu" });
  await expect(ask).toContainText(/Limite do provedor/);
  await expect(ask).toContainText("Gemini · gemini-3.5-flash");
  await ask.getByRole("button", { name: "Tentar com a próxima" }).click();
  await expect(page.getByRole("dialog", { name: "Criar 2 cards" })).toBeVisible();
  expect(sent.slice(-2).map((s) => s.key)).toEqual([KEY, KEY2]);

  // A que falhou fica de lado: o pedido seguinte vai direto para a segunda, sem perguntar.
  await page
    .getByRole("dialog", { name: "Criar 2 cards" })
    .getByRole("button", { name: "Cancelar" })
    .click();
  await page.getByRole("button", { name: "Ações da nota" }).click();
  await page.getByRole("menuitem", { name: "Gerar cards com IA" }).click();
  await expect(page.getByRole("dialog", { name: "Criar 2 cards" })).toBeVisible();
  expect(sent.at(-1)?.key).toBe(KEY2);
});

test("IA: o mascote altera a nota aberta mandando só as mudanças, e o uso aparece nos Ajustes", async ({
  page,
}) => {
  const sent = await fakeGemini(page);
  await configure(page);

  await page.goto("/notas");
  await page.getByRole("button", { name: "Nova nota" }).click();
  await page.getByLabel("Título da nota").fill("Citologia");
  await page.getByLabel("Conteúdo da nota").click();
  await page.getByLabel("Conteúdo da nota").pressSequentially("A mitocôndria faz a fotossíntese.");
  await page.keyboard.press("Enter");
  await page.getByLabel("Conteúdo da nota").pressSequentially("O núcleo guarda o DNA.");
  await expect(page.getByTestId("save-status")).toHaveText("Salvo");
  await page.getByRole("button", { name: "Ações da nota" }).click();
  await page.getByRole("menuitem", { name: "Perguntar à IA sobre esta nota" }).click();
  const chat = page.getByTestId("mascot-chat");

  // Mudança pontual: a IA manda só o trecho trocado; o app monta a nota inteira.
  await chat.getByRole("textbox").fill("corrija o erro da nota");
  await chat.getByRole("button", { name: "Enviar" }).click();
  await accept(page, "Conversar com Estudarella");
  await expect(chat.getByText("Corrigi o erro.")).toBeVisible();
  await expect(chat.getByText("<alteracoes", { exact: false })).toHaveCount(0);
  expect(sent.at(-1)?.system).toContain("<alteracoes");
  await chat.getByRole("button", { name: "Aplicar na nota" }).click();
  const editor = page.getByLabel("Conteúdo da nota");
  await expect(editor).toContainText("A mitocôndria faz a respiração celular.");
  await expect(editor).toContainText("O núcleo guarda o DNA.");

  // Trecho que não existe na nota: o app pede a nota inteira de novo, sem o usuário ver o erro.
  const before = sent.length;
  await chat.getByRole("textbox").fill("acrescente uma linha");
  await chat.getByRole("button", { name: "Enviar" }).click();
  await expect(chat.getByText("Acrescentei.")).toBeVisible();
  await expect(chat.getByTestId("note-proposal").last()).toContainText("O núcleo guarda o DNA.");
  expect(sent.length - before).toBe(2);
  expect(sent.at(-1)?.user).toContain("O app não achou");
  // A conversa seguinte leva só um lembrete da nota entregue, não o texto dela.
  await chat.getByRole("textbox").fill("obrigado");
  await chat.getByRole("button", { name: "Enviar" }).click();
  await expect(chat.getByTestId("chat-answer")).toHaveCount(3);

  // Ajustes: uso por IA e por função, com os tokens informados pelo provedor.
  await page.goto("/ajustes");
  const usage = page.getByRole("region", { name: "Uso da IA" });
  await expect(usage.getByTestId("ai-usage-total")).toContainText(
    // 1 teste da chave + 3 mensagens + 1 releitura da nota inteira.
    /^5 pedidos · [\d,.]+\s?(mil)? ?tokens/,
  );
  await usage.getByLabel("Agrupar").selectOption("feature");
  await expect(usage.getByRole("table")).toContainText("Conversa");
  await expect(usage.getByRole("table")).toContainText("Teste");
});
