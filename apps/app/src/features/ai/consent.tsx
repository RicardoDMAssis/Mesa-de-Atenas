import { create } from "zustand";
import { Button, Dialog, DialogActions } from "../../components/ui";
import { aiError } from "./client";
import { providerById } from "./providers";
import { aiReady, useAiSettings } from "./settings";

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
  const provider = useAiSettings((s) => providerById(s.provider));
  if (!pending) return null;
  return (
    <Dialog
      open
      onClose={() => pending.resolve(false)}
      title={pending.title}
      description={`Para isso, o Estudarella envia ${pending.what} para ${provider.name}, usando a sua chave. A resposta volta só para este aparelho.`}
    >
      {provider.warning && <p className="text-sm text-muted">{provider.warning}</p>}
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
