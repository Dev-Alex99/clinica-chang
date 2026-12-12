import { escapeCsvCell } from "@/lib/admin/reports-service";
import type { DailyPaymentsReport } from "./finance-schemas";
import { PAYMENT_METHOD_LABELS } from "./payment-method-labels";
import { formatBrlCents, PAYMENT_STATUS_LABELS_PT } from "./receipt-pdf";

const CASHFLOW_CSV_HEADERS = [
  "Recibo",
  "Data/Hora",
  "Paciente",
  "Serviço",
  "Forma de Pagamento",
  "Valor (R$)",
  "Status",
  "Recebido por",
] as const;

function formatDateTimeBahiaCompact(date: Date): string {
  const datePart = new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Bahia",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(date);

  const timePart = new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Bahia",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);

  return `${datePart} ${timePart}`;
}

/** A `YYYY-MM-DD` date as `dd/mm/aaaa`. */
function formatBahiaDate(dateBahia: string): string {
  const [year, month, day] = dateBahia.split("-");
  return `${day}/${month}/${year}`;
}

/**
 * Formats a `DailyPaymentsReport` as an Excel-friendly Brazilian CSV
 * with UTF-8 BOM (`\uFEFF`), semicolon (`;`) delimiter, formula-injection protection,
 * and Brazilian `R$` formatted columns.
 */
export function formatDailyCashflowCsv(report: DailyPaymentsReport): string {
  const lines: string[] = [CASHFLOW_CSV_HEADERS.join(";")];

  for (const payment of report.payments) {
    lines.push(
      [
        escapeCsvCell(payment.receiptNumber),
        escapeCsvCell(formatDateTimeBahiaCompact(payment.paidAt)),
        escapeCsvCell(payment.patientDisplayName),
        escapeCsvCell(payment.serviceName),
        escapeCsvCell(PAYMENT_METHOD_LABELS[payment.paymentMethod]),
        escapeCsvCell(formatBrlCents(payment.amountCents)),
        escapeCsvCell(PAYMENT_STATUS_LABELS_PT[payment.status]),
        escapeCsvCell(payment.receivedByName),
      ].join(";"),
    );
  }

  lines.push(
    [
      escapeCsvCell("TOTAL PAGO"),
      escapeCsvCell(formatBahiaDate(report.dateBahia)),
      escapeCsvCell(`${report.summary.countPaid} pagamento(s)`),
      escapeCsvCell(""),
      escapeCsvCell(""),
      escapeCsvCell(formatBrlCents(report.summary.totalPaidCents)),
      escapeCsvCell(""),
      escapeCsvCell(""),
    ].join(";"),
  );

  return `\uFEFF${lines.join("\r\n")}\r\n`;
}
