import { useState } from "react";
import { Button, Select } from "../../components/ui";
import { summarize, type UsageTotal, useAiUsage } from "./usage";

const PERIODS = { 1: "Hoje", 7: "Últimos 7 dias", 30: "Últimos 30 dias" } as const;

const number = new Intl.NumberFormat("pt-BR", { notation: "compact", maximumFractionDigits: 1 });

/** Quanto a IA gastou: tokens de entrada (e do cache), de saída, pedidos e falhas. */
export function AiUsage() {
  const entries = useAiUsage((s) => s.entries);
  const clear = useAiUsage((s) => s.clear);
  const [days, setDays] = useState<keyof typeof PERIODS>(7);
  const [by, setBy] = useState<"connection" | "feature">("connection");
  const rows = summarize(entries, days, by);
  const total = rows.reduce(
    (t, r) => ({
      requests: t.requests + r.requests,
      input: t.input + r.input,
      cached: t.cached + r.cached,
      output: t.output + r.output,
    }),
    { requests: 0, input: 0, cached: 0, output: 0 },
  );

  return (
    <section className="grid gap-3 rounded-xl border border-line p-3" aria-label="Uso da IA">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">Uso da IA</h3>
        <div className="flex gap-2">
          <Select
            aria-label="Período"
            value={days}
            onChange={(e) => setDays(Number(e.target.value) as keyof typeof PERIODS)}
          >
            {Object.entries(PERIODS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
          <Select
            aria-label="Agrupar"
            value={by}
            onChange={(e) => setBy(e.target.value as "connection" | "feature")}
          >
            <option value="connection">Por IA</option>
            <option value="feature">Por função</option>
          </Select>
        </div>
      </div>

      {rows.length === 0 ? (
        <p className="text-sm text-muted">Nenhum uso neste período.</p>
      ) : (
        <>
          <p className="text-sm" data-testid="ai-usage-total">
            {total.requests} {total.requests === 1 ? "pedido" : "pedidos"} ·{" "}
            {number.format(total.input + total.output)} tokens
            {total.cached > 0 && (
              <span className="text-muted">
                {" "}
                · {Math.round((total.cached / Math.max(1, total.input)) * 100)}% da entrada veio do
                cache
              </span>
            )}
          </p>
          <div className="overflow-x-auto">
            <table className="w-full text-sm" aria-label="Uso por item">
              <thead>
                <tr className="text-left text-xs text-muted">
                  <th className="py-1 pr-2 font-medium">{by === "connection" ? "IA" : "Função"}</th>
                  <th className="py-1 pr-2 text-right font-medium">Pedidos</th>
                  <th className="py-1 pr-2 text-right font-medium">Entrada</th>
                  <th className="py-1 pr-2 text-right font-medium">Saída</th>
                  <th className="py-1 text-right font-medium">Falhas</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <UsageRow key={r.key} row={r} />
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-muted">
            Números informados pelos próprios provedores. Entrada é o que o app envia (instruções,
            notas, conversa); saída é o que a IA escreve, que costuma custar mais caro.
          </p>
          <div>
            <Button variant="ghost" onClick={clear}>
              Zerar o registro
            </Button>
          </div>
        </>
      )}
    </section>
  );
}

function UsageRow({ row: r }: { row: UsageTotal }) {
  return (
    <tr className="border-t border-line tabular-nums">
      <td className="max-w-48 truncate py-1.5 pr-2">{r.label}</td>
      <td className="py-1.5 pr-2 text-right">{r.requests}</td>
      <td className="py-1.5 pr-2 text-right">
        {number.format(r.input)}
        {r.cached > 0 && (
          <span className="block text-xs text-muted">{number.format(r.cached)} em cache</span>
        )}
      </td>
      <td className="py-1.5 pr-2 text-right">{number.format(r.output)}</td>
      <td className={`py-1.5 text-right ${r.failures ? "text-danger" : "text-muted"}`}>
        {r.failures}
      </td>
    </tr>
  );
}
