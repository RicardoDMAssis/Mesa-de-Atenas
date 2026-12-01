import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { Card } from "../../components/Card";
import { Button, Field, IconButton, Input, Select } from "../../components/ui";
import { AiUsage } from "./AiUsage";
import { aiChat, listModels } from "./client";
import { clearResting } from "./fallback";
import { loginWithOpenRouter } from "./openrouter";
import { PROVIDERS, type ProviderId, pickModel, providerById } from "./providers";
import {
  type AiConnection,
  type AiFallback,
  connectionName,
  connectionReady,
  useAiSettings,
} from "./settings";

const FALLBACK: Record<AiFallback, string> = {
  ask: "Perguntar se passo para a próxima",
  auto: "Passar para a próxima sem perguntar",
  off: "Não tentar outra (só a primeira da lista)",
};

/**
 * Ajustes › Inteligência artificial: de onde vem a IA, a lista de IAs (provedor, chave e
 * modelos de cada uma, na ordem em que são tentadas) e o que fazer quando uma falha.
 */
export function AiSettings() {
  const s = useAiSettings();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = s.connections.find((c) => c.id === selectedId) ?? s.connections[0];
  const many = s.connections.length > 1;

  return (
    <Card title="Inteligência artificial">
      <div className="grid gap-4">
        <p className="text-sm text-muted">
          Gera cards das notas, explica respostas na revisão, conversa pelo mascote e lê fotos
          difíceis. Use a sua chave de um serviço de IA (vários têm camada grátis). Você pode ter
          mais de uma: se a primeira falhar, a próxima entra no lugar.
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

        <div className="grid gap-2">
          <p className="text-sm font-medium">
            Suas IAs{" "}
            {many && <span className="font-normal text-muted">(tentadas nesta ordem)</span>}
          </p>
          <ol className="grid gap-1.5" aria-label="Suas IAs">
            {s.connections.map((c, i) => (
              <ConnectionRow
                key={c.id}
                connection={c}
                index={i}
                count={s.connections.length}
                selected={c.id === selected?.id}
                onSelect={() => setSelectedId(c.id)}
              />
            ))}
          </ol>
          <div>
            <Button
              onClick={() => {
                const last = s.connections.at(-1);
                setSelectedId(s.addConnection(last?.provider ?? "gemini"));
              }}
            >
              <Plus size={18} aria-hidden />
              Adicionar outra IA
            </Button>
          </div>
        </div>

        {many && (
          <Field
            label="Quando uma IA falhar"
            hint="Limite atingido, serviço fora do ar, chave recusada, modelo que sumiu… A que falhou fica de lado por alguns minutos."
          >
            {(id) => (
              <Select
                id={id}
                value={s.fallback}
                onChange={(e) => s.set({ fallback: e.target.value as AiFallback })}
              >
                {Object.entries(FALLBACK).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        )}

        {selected && (
          <ConnectionEditor
            key={selected.id}
            connection={selected}
            title={many ? `IA ${s.connections.indexOf(selected) + 1}` : null}
            onRemove={
              many
                ? () => {
                    s.removeConnection(selected.id);
                    setSelectedId(null);
                  }
                : null
            }
          />
        )}

        <AiUsage />
      </div>
    </Card>
  );
}

function ConnectionRow({
  connection: c,
  index,
  count,
  selected,
  onSelect,
}: {
  connection: AiConnection;
  index: number;
  count: number;
  selected: boolean;
  onSelect: () => void;
}) {
  const { updateConnection, moveConnection } = useAiSettings();
  const ready = connectionReady(c);
  const name = connectionName(c);
  return (
    <li
      className={`flex items-center gap-2 rounded-xl border p-2 ${
        selected ? "border-accent bg-bg" : "border-line bg-surface"
      }`}
    >
      <input
        type="checkbox"
        className="ml-1"
        aria-label={`Usar a IA ${index + 1} (${name})`}
        checked={c.enabled}
        onChange={(e) => updateConnection(c.id, { enabled: e.target.checked })}
      />
      <button
        type="button"
        className="min-w-0 flex-1 text-left"
        aria-current={selected ? "true" : undefined}
        aria-label={`Editar a IA ${index + 1} (${name})`}
        onClick={onSelect}
      >
        <span className="block truncate text-sm font-medium">
          {index + 1}. {name}
        </span>
        <span className={`block text-xs ${ready && c.enabled ? "text-ok" : "text-muted"}`}>
          {!c.enabled ? "Desligada" : ready ? "Pronta" : "Falta a chave ou o modelo"}
        </span>
      </button>
      {count > 1 && (
        <div className="flex shrink-0 items-center">
          <IconButton
            label={`Subir a IA ${index + 1}`}
            disabled={index === 0}
            onClick={() => moveConnection(c.id, -1)}
          >
            <ArrowUp size={16} aria-hidden />
          </IconButton>
          <IconButton
            label={`Descer a IA ${index + 1}`}
            disabled={index === count - 1}
            onClick={() => moveConnection(c.id, 1)}
          >
            <ArrowDown size={16} aria-hidden />
          </IconButton>
        </div>
      )}
    </li>
  );
}

/** Provedor, chave, modelos e teste de uma IA da lista. */
function ConnectionEditor({
  connection: c,
  title,
  onRemove,
}: {
  connection: AiConnection;
  /** `null` quando há uma IA só (o título não acrescenta nada). */
  title: string | null;
  onRemove: (() => void) | null;
}) {
  const s = useAiSettings();
  const provider = providerById(c.provider);
  const [models, setModels] = useState<string[]>([]);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const update = (patch: Partial<AiConnection>) => {
    s.updateConnection(c.id, patch);
    clearResting();
  };
  const current = () => useAiSettings.getState().connections.find((x) => x.id === c.id) ?? c;

  /** Confere a chave lendo a lista de modelos e escolhe os modelos se ainda não houver. */
  const loadModels = async () => {
    const conn = current();
    setBusy(true);
    setStatus({ ok: true, text: "Conferindo…" });
    try {
      const ids = await listModels(conn);
      setModels(ids);
      const p = providerById(conn.provider);
      const model =
        conn.model && ids.includes(conn.model) ? conn.model : (pickModel(ids, p.prefer) ?? "");
      const visionModel =
        conn.visionModel && ids.includes(conn.visionModel)
          ? conn.visionModel
          : (pickModel(ids, p.preferVision) ?? model);
      update({ model, visionModel });
      setStatus({ ok: true, text: `Chave aceita. ${ids.length} modelos disponíveis.` });
    } catch (e) {
      setStatus({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  /** Testa só esta IA (sem passar para as outras). */
  const test = async () => {
    setBusy(true);
    setStatus({ ok: true, text: "Testando…" });
    try {
      const { text, model } = await aiChat(
        {
          messages: [{ role: "user", content: "Responda só com a palavra: funcionando" }],
          feature: "Teste",
          maxTokens: 400,
        },
        current(),
      );
      setStatus({ ok: true, text: `Funcionando (${model}): “${text.slice(0, 60)}”` });
    } catch (e) {
      setStatus({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const choices = models.length ? models : [c.model, c.visionModel].filter(Boolean);

  return (
    <section
      className="grid gap-4 rounded-xl border border-line p-3"
      aria-label={title ?? "Sua IA"}
    >
      {title && (
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">{title}</h3>
          {onRemove && (
            <Button variant="ghost" onClick={onRemove}>
              <Trash2 size={16} aria-hidden />
              Remover esta IA
            </Button>
          )}
        </div>
      )}

      <Field label="Serviço" hint="Pode repetir o serviço com outra chave ou outro modelo.">
        {(id) => (
          <Select
            id={id}
            value={c.provider}
            onChange={(e) => {
              setModels([]);
              setStatus(null);
              update({ provider: e.target.value as ProviderId, model: "", visionModel: "" });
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

      {c.provider === "custom" && (
        <Field
          label="Endereço"
          hint="Ex.: http://192.168.0.10:11434/v1 para o Ollama no computador."
        >
          {(id) => (
            <Input
              id={id}
              value={c.baseUrl}
              placeholder={provider.baseUrl}
              onChange={(e) => update({ baseUrl: e.target.value })}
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
            value={c.apiKey}
            placeholder="Cole a chave aqui"
            onChange={(e) => update({ apiKey: e.target.value.trim(), model: "", visionModel: "" })}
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
        {c.provider === "openrouter" && (
          <Button
            disabled={busy}
            onClick={async () => {
              try {
                const key = await loginWithOpenRouter();
                if (!key) return;
                update({ apiKey: key, model: "", visionModel: "" });
                await loadModels();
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
          disabled={busy || (provider.needsKey && !c.apiKey)}
          onClick={loadModels}
        >
          Conferir chave e modelos
        </Button>
        <Button disabled={busy || !connectionReady(c)} onClick={test}>
          Testar
        </Button>
        {c.apiKey && (
          <Button
            variant="ghost"
            onClick={() => {
              update({ apiKey: "", model: "", visionModel: "" });
              // Sem nenhuma chave, os avisos de envio voltam a aparecer na próxima vez.
              if (!useAiSettings.getState().connections.some((x) => x.apiKey)) {
                s.set({ consents: {} });
              }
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
              <Select id={id} value={c.model} onChange={(e) => update({ model: e.target.value })}>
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
                value={c.visionModel}
                onChange={(e) => update({ visionModel: e.target.value })}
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
    </section>
  );
}
