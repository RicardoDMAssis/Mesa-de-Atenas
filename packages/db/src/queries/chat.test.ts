import { describe, expect, it } from "vitest";
import { openDb } from "../client";
import { nodeDriver } from "../testing";
import { exportData, importData } from "./backup";
import {
  addChatMessage,
  chatTitleFrom,
  createChatSession,
  deleteChatMessages,
  deleteChatSessions,
  getChatSession,
  listChatMessages,
  listChatSessions,
  renameChatSession,
} from "./chat";

const open = async () => (await openDb(nodeDriver())).db;
const wait = () => new Promise((r) => setTimeout(r, 3));

describe("conversas com o mascote", () => {
  it("título pela primeira pergunta, cortado numa palavra", () => {
    expect(chatTitleFrom("  Qual a diferença\nentre mitose e meiose?")).toBe("Qual a diferença");
    expect(
      chatTitleFrom(
        "Me explica a diferença entre mitose e meiose com exemplos do dia a dia, por favor",
      ),
    ).toBe("Me explica a diferença entre mitose e meiose com exemplos…");
  });

  it("guarda mensagens em ordem, dá título e ordena a lista pela última mensagem", async () => {
    const db = await open();
    const a = await createChatSession(db);
    await addChatMessage(db, { sessionId: a, role: "user", text: "O que é mitose?" });
    await wait();
    await addChatMessage(db, {
      sessionId: a,
      role: "assistant",
      text: "Divisão celular.",
      note: { title: "Mitose", text: "- prófase" },
    });
    await wait();
    const b = await createChatSession(db);
    await addChatMessage(db, { sessionId: b, role: "user", text: "Revolução Francesa" });
    await wait();
    await addChatMessage(db, { sessionId: a, role: "user", text: "E meiose?" });

    expect((await getChatSession(db, a))?.title).toBe("O que é mitose?");
    expect((await listChatSessions(db)).map((s) => s.id)).toEqual([a, b]);
    const messages = await listChatMessages(db, a);
    expect(messages.map((m) => [m.role, m.text])).toEqual([
      ["user", "O que é mitose?"],
      ["assistant", "Divisão celular."],
      ["user", "E meiose?"],
    ]);
    expect(messages[1]?.note).toEqual({ title: "Mitose", text: "- prófase" });

    // Busca no título e no texto das mensagens.
    expect((await listChatSessions(db, { query: "francesa" })).map((s) => s.id)).toEqual([b]);
    expect((await listChatSessions(db, { query: "celular" })).map((s) => s.id)).toEqual([a]);
  });

  it("renomear, refazer (apagar a resposta) e apagar conversas", async () => {
    const db = await open();
    const a = await createChatSession(db);
    await addChatMessage(db, { sessionId: a, role: "user", text: "Pergunta" });
    const answer = await addChatMessage(db, { sessionId: a, role: "assistant", text: "Resposta" });
    await renameChatSession(db, a, "  Biologia  ");
    expect((await getChatSession(db, a))?.title).toBe("Biologia");
    await deleteChatMessages(db, [answer]);
    expect((await listChatMessages(db, a)).map((m) => m.text)).toEqual(["Pergunta"]);

    const b = await createChatSession(db, "Outra");
    await deleteChatSessions(db, [a]);
    expect((await listChatSessions(db)).map((s) => s.id)).toEqual([b]);
    expect(await listChatMessages(db, a)).toEqual([]);
    await deleteChatSessions(db);
    expect(await listChatSessions(db)).toEqual([]);
  });

  it("entram no backup", async () => {
    const db = await open();
    const a = await createChatSession(db);
    await addChatMessage(db, { sessionId: a, role: "user", text: "Guardada?" });
    const data = await exportData(db);
    const other = await open();
    await importData(other, data);
    expect((await listChatMessages(other, a)).map((m) => m.text)).toEqual(["Guardada?"]);
  });
});
