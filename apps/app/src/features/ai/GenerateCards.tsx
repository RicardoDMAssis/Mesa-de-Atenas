import { useState } from "react";
import { useToast } from "../../components/Toast";
import { Button, Dialog, DialogActions } from "../../components/ui";
import { usePluginRequest } from "../../plugin-host/stores";
import { AiError } from "./client";
import { ensureAiConsent } from "./consent";
import { generateCards } from "./tasks";

/**
 * "Gerar cards com IA" de uma nota: a IA sugere os cards e eles passam pela mesma tela de
 * confirmação dos plugins (escolher o baralho, marcar, editar). Os cards ficam ligados à nota.
 */
export function useGenerateCards() {
  const [running, setRunning] = useState<AbortController | null>(null);
  const [error, setError] = useState<string | null>(null);

  const start = async (note: { id?: string; title: string; text: string }) => {
    if (!note.text.trim()) {
      useToast.getState().show("A nota está vazia.");
      return;
    }
    const controller = new AbortController();
    try {
      await ensureAiConsent("cards-da-nota", "Gerar cards com IA", "o título e o texto desta nota");
      setError(null);
      setRunning(controller);
      const items = await generateCards(note.title, note.text, controller.signal);
      setRunning(null);
      const ids = await usePluginRequest.getState().ask({
        kind: "batch",
        pluginId: null,
        pluginName: "IA do Estudarella",
        items,
        deckName: note.title.trim() || "Cards da nota",
        ...(note.id ? { noteId: note.id } : {}),
      });
      if (ids.length) useToast.getState().show(`${ids.length} cards criados.`);
    } catch (e) {
      setRunning(null);
      if (e instanceof AiError && e.code === "aborted") return;
      setError(e instanceof Error ? e.message : "Não foi possível gerar os cards.");
    }
  };

  const dialog = (
    <Dialog
      open={running !== null || error !== null}
      onClose={() => {
        running?.abort();
        setRunning(null);
        setError(null);
      }}
      title={error ? "Não deu para gerar os cards" : "Gerando cards com IA…"}
      description={
        error ?? "A IA está lendo a nota e preparando os cards. Você confere todos antes de criar."
      }
    >
      {running && <progress className="w-full" aria-label="Gerando cards" />}
      <DialogActions>
        <Button
          onClick={() => {
            running?.abort();
            setRunning(null);
            setError(null);
          }}
        >
          {error ? "Fechar" : "Cancelar"}
        </Button>
      </DialogActions>
    </Dialog>
  );

  return { start, dialog };
}
