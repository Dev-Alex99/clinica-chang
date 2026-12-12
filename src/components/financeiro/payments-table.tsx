import { ActionMenu } from "@/components/ui/action-menu";
import { ButtonLink } from "@/components/ui/button";
import { DocumentIcon, RotateCcwIcon } from "@/components/ui/icons";
import { StatusBadge } from "@/components/ui/status-badge";
import { PAYMENT_METHOD_LABELS, formatTimeBahia, receiptHref } from "./cashier-types";
import type { PaymentRecord } from "./cashier-types";
import { formatBrl } from "./money-format";

export interface PaymentsTableProps {
  /** Names the table and its scroll region ("Pagamentos de sexta-feira, 11 de dezembro"). */
  readonly caption: string;
  readonly payments: readonly PaymentRecord[];
  readonly onRefund: (payment: PaymentRecord) => void;
}

/** In a narrow container each cell carries its own label; wide, the header row does. */
function CellLabel({ children }: { readonly children: string }) {
  return <span className="text-neutral-600 @3xl:hidden">{children}</span>;
}

const CELL =
  "flex items-center justify-between gap-3 py-0.5 @3xl:table-cell @3xl:px-3 @3xl:py-2.5 @3xl:align-middle";

/**
 * The day's payments: a table when its panel is wide, a stacked list with labels when it is
 * narrow (container query, so it follows the panel and not the window).
 */
export function PaymentsTable({ caption, payments, onRefund }: PaymentsTableProps) {
  return (
    <div className="@container">
      <div role="region" aria-label={caption} tabIndex={0} className="overflow-x-auto">
        <table className="block w-full text-left text-sm @3xl:table">
          <caption className="sr-only">{caption}</caption>
          <thead className="hidden @3xl:table-header-group">
            <tr className="border-b border-neutral-200 text-sm text-neutral-600">
              <th scope="col" className="px-3 py-2 font-medium">
                Paciente
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                Serviço
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                Forma
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                Hora
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                Recibo
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium">
                Valor
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                Status
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium">
                <span className="sr-only">Ações</span>
              </th>
            </tr>
          </thead>
          <tbody className="block divide-y divide-neutral-200 @3xl:table-row-group">
            {payments.map((payment) => {
              const isCancelled = payment.status === "CANCELLED";
              return (
                <tr
                  key={payment.id}
                  data-focus-return={`payment-${payment.id}`}
                  className="block py-3 @3xl:table-row @3xl:py-0"
                >
                  <th
                    scope="row"
                    className="block pb-1 text-left font-semibold text-neutral-900 @3xl:table-cell @3xl:px-3 @3xl:py-2.5 @3xl:align-middle"
                  >
                    {payment.patientDisplayName}
                    {payment.notes !== null && payment.notes.length > 0 ? (
                      <span className="block max-w-xs truncate text-xs font-normal text-neutral-600">
                        {payment.notes}
                      </span>
                    ) : null}
                  </th>
                  <td className={CELL}>
                    <CellLabel>Serviço</CellLabel>
                    <span className="text-right @3xl:text-left">
                      {payment.serviceName}
                      {isCancelled && payment.cancellationReason !== null ? (
                        <span className="block text-xs text-neutral-600">
                          Motivo: {payment.cancellationReason}
                        </span>
                      ) : null}
                    </span>
                  </td>
                  <td className={`${CELL} @3xl:whitespace-nowrap`}>
                    <CellLabel>Forma</CellLabel>
                    {PAYMENT_METHOD_LABELS[payment.paymentMethod]}
                  </td>
                  <td className={`${CELL} tabular-nums`}>
                    <CellLabel>Hora</CellLabel>
                    {formatTimeBahia(payment.paidAt)}
                  </td>
                  <td className={`${CELL} @3xl:whitespace-nowrap`}>
                    <CellLabel>Recibo</CellLabel>
                    <span className="font-mono text-xs">{payment.receiptNumber}</span>
                  </td>
                  <td className={`${CELL} @3xl:text-right @3xl:whitespace-nowrap`}>
                    <CellLabel>Valor</CellLabel>
                    <span
                      className={`font-semibold tabular-nums ${
                        isCancelled ? "text-neutral-500 line-through" : "text-neutral-900"
                      }`}
                    >
                      {formatBrl(payment.amountCents)}
                    </span>
                  </td>
                  <td className={CELL}>
                    <CellLabel>Status</CellLabel>
                    <StatusBadge kind="payment" status={payment.status} />
                  </td>
                  <td className="flex items-center justify-end gap-1 pt-2 @3xl:table-cell @3xl:px-3 @3xl:py-2.5 @3xl:text-right @3xl:whitespace-nowrap">
                    <ButtonLink
                      href={receiptHref(payment.id)}
                      target="external"
                      variant="ghost"
                      size="sm"
                      icon={<DocumentIcon />}
                      aria-label={`Abrir recibo ${payment.receiptNumber} (PDF)`}
                    >
                      Recibo
                    </ButtonLink>
                    {isCancelled ? null : (
                      <ActionMenu
                        label={`Mais ações para o recibo ${payment.receiptNumber}`}
                        items={[
                          {
                            label: "Estornar pagamento",
                            icon: <RotateCcwIcon />,
                            danger: true,
                            onSelect: () => {
                              onRefund(payment);
                            },
                          },
                        ]}
                      />
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
