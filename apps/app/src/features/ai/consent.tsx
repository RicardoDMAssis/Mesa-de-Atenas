import { useState } from "react";
import { create } from "zustand";
import { useShallow } from "zustand/react/shallow";
import { Button, Dialog, DialogActions } from "../../components/ui";
import { aiError } from "./client";
import { useFallbackPending } from "./fallback";
import { providerById } from "./providers";
import { activeConnections, aiReady, connectionName, useAiSettings } from "./settings";

/*
 * Antes da primeira vez em cada função (e em cada plugin), o app mostra o que vai ser enviado e
 * para onde. Aceito uma vez, não pergunta de novo naquele aparelho.
 */

interface Pending {
  feature: string;
  title: string;
  /** O que vai ser enviado, em linguagem de usuário ("o texto desta nota"). */
  what: string;
  resolve: (ok: boolean) => void;
}

const usePending = create<{ pending: Pending | null }>(() => ({ pending: null }));

/**
 * Garante que a IA está configurada e que o usuário aceitou enviar `what` nesta função.
 * Lança `AiError` se não estiver configurada ou se o usuário recusar.
 */
export async function ensureAiConsent(feature: string, title: string, what: string) {
  const settings = useAiSettings.getState();
  if (settings.source === "subscription") throw aiError("subscription_unavailable");
  if (!aiReady(settings)) throw aiError("not_configured");
  if (settings.consents[feature]) return;
  const ok = await new Promise<boolean>((resolve) => {
    usePending.getState().pending?.resolve(false);
    usePending.setState({ pending: { feature, title, what, resolve } });
  });
  usePending.setState({ pending: null });
  if (!ok) throw aiError("aborted");
  const current = useAiSettings.getState();
  current.set({ consents: { ...current.consents, [feature]: true } });
}

export function AiConsentDialog() {
  const pending = usePending((s) => s.pending);
  // Provedores das IAs ligadas, na ordem da lista, sem repetir.
  const providers = useAiSettings(
    useShallow((s) => [...new Set(activeConnections(s).map((c) => c.provider))]),
  ).map(providerById);
  if (!pending) return null;
  const first = providers[0];
  const others = providers.slice(1).map((p) => p.name);
  const where = first
    ? others.length
      ? `${first.name} (ou, se ele falhar, para ${others.join(", ")})`
      : first.name
    : "a sua IA";
  return (
    <Dialog
      open
      onClose={() => pending.resolve(false)}
      title={pending.title}
      description={`Para isso, o Estudarella envia ${pending.what} para ${where}, usando a sua chave. A resposta volta só para este aparelho.`}
    >
      {providers.map(
        (p) =>
          p.warning && (
            <p key={p.id} className="text-sm text-muted">
              {p.warning}
            </p>
          ),
      )}
      <p className="text-sm text-muted">Esta pergunta aparece só na primeira vez.</p>
      <DialogActions>
        <Button onClick={() => pending.resolve(false)}>Cancelar</Button>
        <Button variant="primary" onClick={() => pending.resolve(true)}>
          Enviar e continuar
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/** "A IA não respondeu: tentar com a próxima?" (ver `fallback.ts`). */
export function AiFallbackDialog() {
  const pending = useFallbackPending((s) => s.pending);
  const [always, setAlways] = useState(false);
  if (!pending) return null;
  const answer = (next: boolean) => {
    pending.resolve(next ? (always ? "always" : "next") : "cancel");
    setAlways(false);
  };
  return (
    <Dialog
      open
      onClose={() => answer(false)}
      title="A IA não respondeu"
      description={`${connectionName(pending.failed)}: ${pending.reason}`}
    >
      <p className="text-sm">
        Tentar com a próxima da sua lista, <strong>{connectionName(pending.next)}</strong>?
      </p>
      <p className="text-sm text-muted">
        A que falhou fica de lado por alguns minutos: os próximos pedidos já começam pela outra.
      </p>
      <label className="flex min-h-11 items-center gap-3 text-sm">
        <input type="checkbox" checked={always} onChange={(e) => setAlways(e.target.checked)} />
        Daqui em diante, passar para a próxima sem perguntar
      </label>
      <DialogActions>
        <Button onClick={() => answer(false)}>Cancelar</Button>
        <Button variant="primary" onClick={() => answer(true)}>
          Tentar com a próxima
        </Button>
      </DialogActions>
    </Dialog>
  );
}
