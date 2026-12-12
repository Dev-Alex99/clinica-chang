import type { DailySummary } from "./cashier-types";
import { formatBrl } from "./money-format";

interface Kpi {
  readonly label: string;
  readonly value: string;
  readonly detail?: string | undefined;
}

function kpisOf(summary: DailySummary): readonly Kpi[] {
  const { byMethod } = summary;
  const cardTotal = byMethod.CREDIT_CARD + byMethod.DEBIT_CARD;
  return [
    {
      label: "Total recebido",
      value: formatBrl(summary.totalPaidCents),
      detail: byMethod.TRANSFER > 0 ? `Transferência: ${formatBrl(byMethod.TRANSFER)}` : undefined,
    },
    { label: "Pix", value: formatBrl(byMethod.PIX) },
    {
      label: "Cartão",
      value: formatBrl(cardTotal),
      detail:
        cardTotal > 0
          ? `Crédito ${formatBrl(byMethod.CREDIT_CARD)} · Débito ${formatBrl(byMethod.DEBIT_CARD)}`
          : undefined,
    },
    { label: "Dinheiro", value: formatBrl(byMethod.CASH) },
    {
      label: "Pagamentos",
      value: String(summary.countPaid),
      detail:
        summary.countCancelled > 0
          ? `${summary.countCancelled} ${summary.countCancelled === 1 ? "estornado" : "estornados"}`
          : undefined,
    },
  ];
}

/** The day's closing in one row of figures that share one style. */
export function CashierSummary({ summary }: { readonly summary: DailySummary }) {
  return (
    <section aria-label="Resumo do caixa">
      <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-neutral-200 bg-neutral-200 lg:grid-cols-5">
        {kpisOf(summary).map((kpi) => (
          <div
            key={kpi.label}
            className="flex flex-col gap-1 bg-white px-4 py-3 last:col-span-2 lg:last:col-span-1"
          >
            <dt className="text-sm text-neutral-600">{kpi.label}</dt>
            <dd className="text-xl font-semibold tabular-nums text-neutral-900">{kpi.value}</dd>
            {kpi.detail === undefined ? null : (
              <dd className="text-xs tabular-nums text-neutral-600">{kpi.detail}</dd>
            )}
          </div>
        ))}
      </dl>
    </section>
  );
}
