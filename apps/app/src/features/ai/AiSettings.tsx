import { useState } from "react";
import { Card } from "../../components/Card";
import { Button, Field, Input, Select } from "../../components/ui";
import { aiChat, listModels } from "./client";
import { loginWithOpenRouter } from "./openrouter";
import { PROVIDERS, type ProviderId, pickModel, providerById } from "./providers";
import { aiReady, useAiSettings } from "./settings";

/** Ajustes › Inteligência artificial: de onde vem a IA, a chave, o modelo e o teste. */
export function AiSettings() {
  const s = useAiSettings();
  const provider = providerById(s.provider);
  const [models, setModels] = useState<string[]>([]);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  /** Confere a chave lendo a lista de modelos e escolhe os modelos se ainda não houver. */
  const loadModels = async (settings = useAiSettings.getState()) => {
    setBusy(true);
    setStatus({ ok: true, text: "Conferindo…" });
    try {
      const ids = await listModels(settings);
      setModels(ids);
      const p = providerById(settings.provider);
      const model =
        settings.model && ids.includes(settings.model)
          ? settings.model
          : (pickModel(ids, p.prefer) ?? "");
      const visionModel =
        settings.visionModel && ids.includes(settings.visionModel)
          ? settings.visionModel
          : (pickModel(ids, p.preferVision) ?? model);
      useAiSettings.getState().set({ model, visionModel });
      setStatus({ ok: true, text: `Chave aceita. ${ids.length} modelos disponíveis.` });
    } catch (e) {
      setStatus({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const test = async () => {
    setBusy(true);
    setStatus({ ok: true, text: "Testando…" });
    try {
      const { text, model } = await aiChat({
        messages: [{ role: "user", content: "Responda só com a palavra: funcionando" }],
        maxTokens: 400,
      });
      setStatus({ ok: true, text: `Funcionando (${model}): “${text.slice(0, 60)}”` });
    } catch (e) {
      setStatus({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const choices = models.length ? models : [s.model, s.visionModel].filter(Boolean);

  return (
    <Card title="Inteligência artificial">
      <div className="grid gap-4">
        <p className="text-sm text-muted">
          Gera cards das notas, explica respostas na revisão, conversa pelo mascote e lê fotos
          difíceis. Use a sua chave de um serviço de IA (vários têm camada grátis).
        </p>

        <fieldset className="grid gap-2">
          <legend className="mb-1 text-sm font-medium">De onde vem a IA</legend>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              name="fonte-ia"
              checked={s.source === "own"}
              onChange={() => s.set({ source: "own" })}
            />
            Minha chave (grátis no app)
          </label>
          <label className="flex items-center gap-2 text-sm text-muted">
            <input type="radio" name="fonte-ia" disabled checked={s.source === "subscription"} />
            Assinatura do Estudarella (em breve, junto com a conta)
          </label>
        </fieldset>

        <Field label="Serviço">
          {(id) => (
            <Select
              id={id}
              value={s.provider}
              onChange={(e) => {
                setModels([]);
                setStatus(null);
                s.set({ provider: e.target.value as ProviderId, model: "", visionModel: "" });
              }}
            >
              {PROVIDERS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
          )}
        </Field>

        {s.provider === "custom" && (
          <Field
            label="Endereço"
            hint="Ex.: http://192.168.0.10:11434/v1 para o Ollama no computador."
          >
            {(id) => (
              <Input
                id={id}
                value={s.baseUrl}
                placeholder={provider.baseUrl}
                onChange={(e) => s.set({ baseUrl: e.target.value })}
              />
            )}
          </Field>
        )}

        <Field
          label={provider.needsKey ? "Chave de API" : "Chave de API (se o serviço pedir)"}
          hint="Fica só neste aparelho: não vai para o backup, para o nosso servidor nem para os plugins."
        >
          {(id) => (
            <Input
              id={id}
              type="password"
              autoComplete="off"
              spellCheck={false}
              value={s.apiKey}
              placeholder="Cole a chave aqui"
              onChange={(e) => s.set({ apiKey: e.target.value.trim(), model: "", visionModel: "" })}
            />
          )}
        </Field>

        <div className="flex flex-wrap gap-2">
          {provider.keyUrl && (
            <a
              href={provider.keyUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex min-h-11 items-center text-sm font-medium text-accent"
            >
              Criar uma chave em {new URL(provider.keyUrl).hostname}
            </a>
          )}
          {s.provider === "openrouter" && (
            <Button
              disabled={busy}
              onClick={async () => {
                try {
                  const key = await loginWithOpenRouter();
                  if (!key) return;
                  s.set({ apiKey: key, model: "", visionModel: "" });
                  await loadModels(useAiSettings.getState());
                } catch (e) {
                  setStatus({ ok: false, text: (e as Error).message });
                }
              }}
            >
              Entrar com OpenRouter
            </Button>
          )}
        </div>

        <div className="flex flex-wrap gap-2">
          <Button
            variant="primary"
            disabled={busy || (provider.needsKey && !s.apiKey)}
            onClick={() => loadModels()}
          >
            Conferir chave e modelos
          </Button>
          <Button disabled={busy || !aiReady(s)} onClick={test}>
            Testar
          </Button>
          {s.apiKey && (
            <Button
              variant="ghost"
              onClick={() => {
                s.set({ apiKey: "", model: "", visionModel: "", consents: {} });
                setModels([]);
                setStatus({ ok: true, text: "Chave apagada deste aparelho." });
              }}
            >
              Apagar chave
            </Button>
          )}
        </div>

        {choices.length > 0 && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Modelo para texto">
              {(id) => (
                <Select id={id} value={s.model} onChange={(e) => s.set({ model: e.target.value })}>
                  {choices.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label="Modelo para fotos" hint="Precisa ler imagens.">
              {(id) => (
                <Select
                  id={id}
                  value={s.visionModel}
                  onChange={(e) => s.set({ visionModel: e.target.value })}
                >
                  {choices.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          </div>
        )}

        {status && (
          <p role="status" className={`text-sm ${status.ok ? "text-muted" : "text-danger"}`}>
            {status.text}
          </p>
        )}
        {provider.warning && <p className="text-xs text-muted">{provider.warning}</p>}
      </div>
    </Card>
  );
}
