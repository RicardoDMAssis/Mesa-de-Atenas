import { expect, type Page, test } from "@playwright/test";
import { accept, configure, fakeGemini } from "./ajuda/ia";

/*
 * Conversas com o mascote, como no ChatGPT/Gemini: guardadas no banco, lista, renomear, buscar,
 * apagar, resposta aos poucos, refazer, salvar como nota, e por voz (microfone e leitura em voz
 * alta simulados no navegador). Pelo widget do Início, pelo mascote do canto e pela tela cheia.
 */

/** Microfone e voz falsos: o "usuário" diz `window.__fala`; o que o app lê vai para `__lido`. */
async function fakeVoice(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as Record<string, unknown>;
    w.__fala = "o que é mitose";
    w.__lido = [] as string[];
    class FakeRecognition {
      lang = "";
      interimResults = false;
      continuous = false;
      onresult: ((e: unknown) => void) | null = null;
      onerror: ((e: unknown) => void) | null = null;
      onend: (() => void) | null = null;
      start() {
        // `__falas`: uma fala por vez (conversa por voz); senão, sempre `__fala`.
        const queue = w.__falas as string[] | undefined;
        const text = queue?.length ? String(queue.shift()) : String(w.__fala);
        setTimeout(() => {
          const result = Object.assign([{ transcript: text }], { isFinal: true });
          this.onresult?.({ results: [result] });
          // Sem `continuous`, para sozinho no primeiro silêncio; com ele, só quando o app mandar.
          if (!this.continuous) setTimeout(() => this.onend?.(), 150);
        }, 100);
      }
      stop() {
        this.onend?.();
      }
      abort() {
        this.onend?.();
      }
    }
    w.webkitSpeechRecognition = FakeRecognition;
    w.SpeechRecognition = FakeRecognition;
    const synth = {
      speak(u: { text: string; onend?: () => void }) {
        (w.__lido as string[]).push(u.text);
        setTimeout(() => u.onend?.(), 50);
      },
      cancel() {},
      getVoices: () => [],
    };
    Object.defineProperty(window, "speechSynthesis", { value: synth, configurable: true });
    w.SpeechSynthesisUtterance = class {
      lang = "";
      voice = null;
      onend: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor(public text: string) {}
    };
  });
}

async function chooseMascot(page: Page) {
  await page.goto("/ajustes");
  await page
    .locator("label")
    .filter({ has: page.getByRole("radio", { name: "Sapinho", exact: true }) })
    .click();
}

test("conversas: pelo Início, guardadas, lista, renomear, buscar, refazer, nota e apagar", async ({
  page,
}) => {
  const sent = await fakeGemini(page);
  await configure(page);
  await chooseMascot(page);

  // Widget do Início: perguntar já abre a conversa, com a resposta chegando aos poucos.
  await page.goto("/");
  await page.getByLabel("Pergunte ao Sapinho").fill("Qual a diferença entre mitose e meiose?");
  await page.getByRole("button", { name: "Perguntar" }).click();
  await accept(page, "Conversar com Sapinho");
  const panel = page.getByTestId("mascot-chat");
  await expect(panel.getByText(/Mitose gera duas células iguais/)).toBeVisible();
  await expect(panel.getByText("Qual a diferença entre mitose e meiose?").first()).toBeVisible();
  // O título vem da primeira pergunta.
  await expect(panel.locator("header")).toContainText("Qual a diferença entre mitose e meiose?");
  expect(sent.at(-1)?.system).toContain("Sapinho");

  // Continua o assunto: o histórico vai junto.
  await panel.getByRole("textbox").fill("Faça uma nota sobre mitose");
  await panel.getByRole("textbox").press("Enter");
  // Espera a segunda resposta existir (conferir só o "carregando" podia passar antes de começar).
  await expect(panel.getByTestId("chat-answer")).toHaveCount(2);
  await expect(panel.getByTestId("chat-streaming")).toHaveCount(0);
  await expect(panel.getByTestId("chat-answer").last()).toContainText("Preparei a nota.");
  expect(sent.at(-1)?.user).toContain("Faça uma nota sobre mitose");

  // Refazer a última resposta não duplica.
  const before = sent.length;
  await panel.getByRole("button", { name: "Refazer a resposta" }).click();
  await expect.poll(() => sent.length).toBe(before + 1);
  await expect(panel.getByTestId("chat-streaming")).toHaveCount(0);
  await expect(panel.getByRole("button", { name: "Refazer a resposta" })).toBeVisible();
  await expect(panel.getByTestId("chat-answer")).toHaveCount(2);

  // Fica guardada: recarregar e abrir pela tela Conversas.
  await page.reload();
  await page.goto("/conversas");
  const list = page.getByTestId("chat-list");
  await expect(list.getByText("Qual a diferença entre mitose e meiose?")).toBeVisible();
  await list.getByText("Qual a diferença entre mitose e meiose?").click();
  const chat = page.getByTestId("chat-page");
  await expect(chat.getByTestId("chat-answer")).toHaveCount(2);
  await expect(chat.getByText(/Mitose gera duas células iguais/)).toBeVisible();

  // Salvar uma resposta como nota.
  await chat.getByRole("button", { name: "Salvar como nota" }).first().click();
  const create = page.getByRole("dialog", { name: "Criar nota" });
  await expect(create.getByLabel("Texto")).toHaveValue(/Mitose gera duas células iguais/);
  await create.getByRole("button", { name: "Cancelar" }).click();

  // Nova conversa, renomear e buscar.
  await page.getByRole("button", { name: "Nova conversa" }).first().click();
  await expect(page).toHaveURL(/\/conversas\/nova$/);
  await chat.getByRole("textbox").fill("Me dá uma dica de estudo");
  await chat.getByRole("button", { name: "Enviar" }).click();
  await expect(page).toHaveURL(/\/conversas\/[0-9a-f-]{36}$/);
  await expect(chat.getByTestId("chat-answer")).toHaveCount(1);
  // No celular, a lista e a conversa ficam em telas separadas.
  if (test.info().project.name === "celular") {
    await page.getByRole("link", { name: "Voltar às conversas" }).click();
  }
  await expect(list.getByRole("button", { name: /^Me dá uma dica de estudo/ })).toBeVisible();
  await list.getByRole("button", { name: "Ações da conversa Me dá uma dica de estudo" }).click();
  await page.getByRole("menuitem", { name: "Renomear" }).click();
  await page.getByRole("dialog", { name: "Renomear conversa" }).getByLabel("Nome").fill("Dicas");
  await page
    .getByRole("dialog", { name: "Renomear conversa" })
    .getByRole("button", { name: "Salvar" })
    .click();
  await expect(list.getByRole("button", { name: /^Dicas/ })).toBeVisible();
  await list.getByLabel("Buscar nas conversas").fill("diferença");
  await expect(list.getByRole("button", { name: /^Dicas/ })).toHaveCount(0);
  await expect(
    list.getByRole("button", { name: /^Qual a diferença entre mitose e meiose/ }),
  ).toBeVisible();
  await list.getByLabel("Buscar nas conversas").fill("");

  // Apagar uma e depois todas.
  await list.getByRole("button", { name: "Ações da conversa Dicas" }).click();
  await page.getByRole("menuitem", { name: "Apagar" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Apagar" }).click();
  await expect(list.getByRole("button", { name: /^Dicas/ })).toHaveCount(0);
  await list.getByRole("button", { name: "Apagar todas as conversas" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Apagar" }).click();
  await expect(list.getByText("Nenhuma conversa ainda.")).toBeVisible();
});

test("conversas: por voz, pelo mascote do canto (fala a pergunta e ouve a resposta)", async ({
  page,
}) => {
  await fakeVoice(page);
  await fakeGemini(page);
  await configure(page);
  await chooseMascot(page);

  // Mascote do canto: o balão tem "Pergunte ao…" e "Conversar".
  await page.goto("/notas");
  await page.getByRole("button", { name: "Falar com Sapinho" }).click();
  await page.getByRole("button", { name: "Conversar" }).click();
  const panel = page.getByTestId("mascot-chat");
  await expect(panel).toBeVisible();
  // O mascote do canto some enquanto a conversa está aberta.
  await expect(page.getByTestId("companion")).toHaveCount(0);

  // Falar: o microfone escuta, envia sozinho no silêncio e a resposta é lida em voz alta.
  await panel.getByRole("button", { name: "Falar" }).click();
  await accept(page, "Conversar com Sapinho");
  await expect(panel.getByText("o que é mitose").first()).toBeVisible();
  await expect(panel.getByText(/Mitose gera duas células iguais/)).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __lido: string[] }).__lido))
    .toEqual([expect.stringContaining("Mitose gera duas células iguais")]);

  // Escrevendo, não lê em voz alta… a menos que "Ler as respostas em voz alta" esteja ligado.
  await panel.getByRole("textbox").fill("E meiose?");
  await panel.getByRole("textbox").press("Enter");
  await expect(panel.getByTestId("chat-answer")).toHaveCount(2);
  expect(
    await page.evaluate(() => (window as unknown as { __lido: string[] }).__lido),
  ).toHaveLength(1);
  await panel.getByRole("button", { name: "Ler as respostas em voz alta" }).click();
  await panel.getByRole("textbox").fill("Obrigado!");
  await panel.getByRole("textbox").press("Enter");
  await expect(panel.getByTestId("chat-answer")).toHaveCount(3);
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __lido: string[] }).__lido.length))
    .toBe(2);

  // "Ouvir" lê uma resposta antiga, sem marcações.
  await panel.getByRole("button", { name: "Ouvir" }).first().click();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __lido: string[] }).__lido.length))
    .toBe(3);

  // No computador, "Abrir em tela cheia" leva a mesma conversa para a tela Conversas.
  if (test.info().project.name === "computador") {
    await panel.getByRole("button", { name: "Abrir em tela cheia" }).click();
    await expect(page).toHaveURL(/\/conversas\/[0-9a-f-]{36}$/);
    await expect(page.getByTestId("chat-page").getByTestId("chat-answer")).toHaveCount(3);
  }
});

test("conversa por voz: ouve, responde falando, volta a ouvir e encerra com tchau", async ({
  page,
}) => {
  await fakeVoice(page);
  const sent = await fakeGemini(page);
  await configure(page);
  await chooseMascot(page);

  await page.goto("/notas");
  await page.getByRole("button", { name: "Falar com Sapinho" }).click();
  await page.getByRole("button", { name: "Conversar" }).click();
  const panel = page.getByTestId("mascot-chat");
  await page.evaluate(() => {
    (window as unknown as { __falas: string[] }).__falas = ["o que é mitose", "e meiose", "tchau"];
  });
  await panel.getByRole("button", { name: "Conversar por voz" }).click();
  await accept(page, "Conversar com Sapinho");
  await expect(panel.getByTestId("voice-chat")).toBeVisible();

  // Duas perguntas faladas, duas respostas lidas em voz alta; "tchau" encerra e volta ao texto.
  await expect(panel.getByTestId("voice-chat")).toHaveCount(0, { timeout: 25_000 });
  const lido = await page.evaluate(() => (window as unknown as { __lido: string[] }).__lido);
  expect(lido).toHaveLength(2);
  expect(lido[0]).toContain("Mitose gera duas células iguais");
  const asked = sent.filter((s) => s.system.includes("mascote do Estudarella"));
  expect(asked.map((s) => s.user)).toEqual([
    expect.stringContaining("o que é mitose"),
    expect.stringContaining("e meiose"),
  ]);
  // As falas ficaram guardadas na conversa, como as escritas.
  await expect(panel.getByText("e meiose").first()).toBeVisible();
  await expect(panel.getByTestId("chat-answer")).toHaveCount(2);
});
