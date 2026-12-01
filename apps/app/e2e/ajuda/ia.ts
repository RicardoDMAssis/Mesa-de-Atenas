import { expect, type Page, type Route } from "@playwright/test";

/*
 * Gemini simulado para os testes de IA: lista de modelos, respostas inteiras ou aos poucos (SSE),
 * conferindo a chave. `sent` guarda o que foi enviado (instrução, pergunta, imagem, modelo).
 */

export const KEY = "chave-de-teste-123";
export const KEY2 = "chave-de-teste-456";
const GEMINI = "https://generativelanguage.googleapis.com/v1beta/openai";

export interface Sent {
  system: string;
  user: string;
  hasImage: boolean;
  model: string;
  key: string;
}

/**
 * `fail`: chaves que, por ora, recebem "limite atingido" (429) nas conversas, para testar a
 * passagem para a próxima IA. Pode mudar no meio do teste.
 */
export async function fakeGemini(page: Page, { fail = new Set<string>() } = {}) {
  const sent: Sent[] = [];
  await page.context().route(`${GEMINI}/**`, async (route: Route) => {
    const req = route.request();
    const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    const key = (req.headers().authorization ?? "").replace(/^Bearer /, "");
    expect([KEY, KEY2]).toContain(key);
    if (req.url().endsWith("/models")) {
      return route.fulfill({
        headers: cors,
        json: {
          data: [
            { id: "models/gemini-2.5-flash" },
            { id: "models/gemini-3.5-flash" },
            { id: "models/gemini-3.5-flash-lite" },
            { id: "models/text-embedding-004" },
          ],
        },
      });
    }
    const body = req.postDataJSON() as {
      stream?: boolean;
      model: string;
      messages: { role: string; content: unknown }[];
    };
    const text = (c: unknown) =>
      typeof c === "string"
        ? c
        : (c as { type: string; text?: string }[]).map((p) => p.text ?? "").join(" ");
    const system = text(body.messages.find((m) => m.role === "system")?.content ?? "");
    const last = body.messages.at(-1)?.content;
    const hasImage = Array.isArray(last) && last.some((p) => p.type === "image_url");
    const user = text(last ?? "");
    sent.push({ system, user, hasImage, model: body.model, key });
    if (fail.has(key)) {
      return route.fulfill({
        status: 429,
        headers: cors,
        json: { error: { code: 429, message: "Resource has been exhausted (e.g. check quota)." } },
      });
    }
    let answer = "funcionando";
    if (system.includes("flashcards")) {
      answer =
        '```json\n[{"frente":"O que faz a mitocôndria?","verso":"A respiração celular."},{"lacuna":"O {{c1::ribossomo}} fabrica proteínas."}]\n```';
    } else if (system.includes("professor que prepara provas")) {
      answer =
        '```json\n[{"tipo":"multipla","enunciado":"Onde ocorre a fotossíntese?","alternativas":["Cloroplasto","Núcleo","Ribossomo","Lisossomo"],"correta":0,"explicacao":"No cloroplasto."}]\n```';
    } else if (system.includes("professor paciente")) {
      answer = "A mitocôndria quebra a glicose e libera energia (ATP), como uma usina da célula.";
    } else if (system.includes("transcreve fotos")) {
      answer = "## Anotações de aula\n\nA fotossíntese acontece nos cloroplastos.\n\n- luz\n- água";
    } else if (system.includes("mascote do Estudarella") && /O app não achou/.test(user)) {
      // Alteração que não bateu: o app pede a nota inteira.
      answer =
        '<nota alvo="atual" titulo="Citologia">A mitocôndria faz a respiração celular.\n\nO núcleo guarda o DNA.</nota>';
    } else if (system.includes("mascote do Estudarella") && /^corrija/i.test(user)) {
      answer =
        'Corrigi o erro.\n<alteracoes titulo="Citologia">\n<trocar>\nA mitocôndria faz a fotossíntese.\n</trocar>\n<por>\nA mitocôndria faz a respiração celular.\n</por>\n</alteracoes>';
    } else if (system.includes("mascote do Estudarella") && /^acrescente/i.test(user)) {
      answer =
        'Acrescentei.\n<alteracoes titulo="Citologia"><trocar>Linha que não existe.</trocar><por>x</por></alteracoes>';
    } else if (system.includes("mascote do Estudarella")) {
      answer = /nota/i.test(user)
        ? 'Claro! Preparei a nota.\n<nota titulo="Mitose">## Fases\n- prófase\n- metáfase\n- anáfase\n- telófase</nota>'
        : "Mitose gera duas células iguais; meiose gera quatro com metade dos cromossomos.";
    }
    // Tokens "gastos": entrada = tamanho do pedido, saída = tamanho da resposta (aproximado).
    const usage = {
      prompt_tokens: Math.ceil((system.length + user.length) / 4),
      completion_tokens: Math.ceil(answer.length / 4),
      prompt_tokens_details: { cached_tokens: 0 },
    };
    if ((body as { stream?: boolean }).stream) {
      // Resposta aos poucos (SSE), em pedaços de 12 caracteres.
      const chunks = answer.match(/[\s\S]{1,12}/g) ?? [];
      const sse = chunks
        .map((c) => `data: ${JSON.stringify({ choices: [{ delta: { content: c } }] })}\n\n`)
        .join("");
      const tail = (body as { stream_options?: { include_usage?: boolean } }).stream_options
        ?.include_usage
        ? `data: ${JSON.stringify({ choices: [], usage })}\n\n`
        : "";
      return route.fulfill({
        headers: { ...cors, "content-type": "text/event-stream" },
        body: `${sse}${tail}data: [DONE]\n\n`,
      });
    }
    return route.fulfill({
      headers: cors,
      json: { choices: [{ message: { role: "assistant", content: answer } }], usage },
    });
  });
  return sent;
}

export async function configure(page: Page) {
  await page.goto("/ajustes");
  await page.getByLabel("Chave de API").fill(KEY);
  await page.getByRole("button", { name: "Conferir chave e modelos" }).click();
  await expect(page.getByText(/Chave aceita\. 4 modelos/)).toBeVisible();
  // Escolhe sozinho o flash estável mais novo (sem lite nem embedding).
  await expect(page.getByLabel("Modelo para texto")).toHaveValue("gemini-3.5-flash");
  await page.getByRole("button", { name: "Testar" }).click();
  await expect(page.getByText(/Funcionando \(gemini-3\.5-flash\)/)).toBeVisible();
}

export const accept = (page: Page, title: string) =>
  page
    .getByRole("dialog", { name: title })
    .getByRole("button", { name: "Enviar e continuar" })
    .click();
