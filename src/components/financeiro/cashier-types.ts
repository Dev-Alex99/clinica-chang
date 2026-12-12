import { z } from "zod";
import type { PaymentMethod, PaymentStatus } from "@/db/schema/enums";
import { formatBrl, MAX_AMOUNT_CENTS, parseBrlAmountCents } from "./money-format";

const PAYMENT_METHOD_VALUES = [
  "PIX",
  "CREDIT_CARD",
  "DEBIT_CARD",
  "CASH",
  "TRANSFER",
] as const satisfies readonly PaymentMethod[];

const PAYMENT_STATUS_VALUES = [
  "PAID",
  "PENDING",
  "CANCELLED",
] as const satisfies readonly PaymentStatus[];

export const paymentRecordSchema = z.object({
  id: z.string(),
  receiptNumber: z.string(),
  patientDisplayName: z.string(),
  serviceName: z.string(),
  amountCents: z.number().int(),
  paymentMethod: z.enum(PAYMENT_METHOD_VALUES),
  status: z.enum(PAYMENT_STATUS_VALUES),
  notes: z.string().nullable(),
  paidAt: z.string(),
  cancellationReason: z.string().nullable(),
});
export type PaymentRecord = z.infer<typeof paymentRecordSchema>;

const methodTotalsSchema = z.object({
  PIX: z.number(),
  CREDIT_CARD: z.number(),
  DEBIT_CARD: z.number(),
  CASH: z.number(),
  TRANSFER: z.number(),
}) satisfies z.ZodType<Record<PaymentMethod, number>>;

export const dailySummarySchema = z.object({
  totalPaidCents: z.number(),
  countPaid: z.number().int(),
  countCancelled: z.number().int(),
  byMethod: methodTotalsSchema,
});
export type DailySummary = z.infer<typeof dailySummarySchema>;

export const dailyPaymentsResponseSchema = z.object({
  data: z.object({
    payments: z.array(paymentRecordSchema),
    summary: dailySummarySchema,
  }),
});

export const servicePriceSchema = z.object({
  id: z.string(),
  name: z.string(),
  specialtyName: z.string().nullable(),
  amountCents: z.number().int(),
  isActive: z.boolean(),
});
export type ServicePrice = z.infer<typeof servicePriceSchema>;

export const pricesResponseSchema = z.object({ data: z.array(servicePriceSchema) });

export const patientSearchItemSchema = z.object({
  id: z.string(),
  cpf: z.string().nullable(),
  fullName: z.string(),
  socialName: z.string().nullable(),
  phone: z.string(),
});
export type PatientSearchItem = z.infer<typeof patientSearchItemSchema>;

export const patientSearchResponseSchema = z.object({ data: z.array(patientSearchItemSchema) });

export const createdPaymentResponseSchema = z.object({ data: paymentRecordSchema });

export const EMPTY_SUMMARY: DailySummary = {
  totalPaidCents: 0,
  countPaid: 0,
  countCancelled: 0,
  byMethod: { PIX: 0, CREDIT_CARD: 0, DEBIT_CARD: 0, CASH: 0, TRANSFER: 0 },
};

/** The payment methods in the order the cashier offers them. */
export const PAYMENT_METHOD_OPTIONS: readonly {
  readonly value: PaymentMethod;
  readonly label: string;
}[] = [
  { value: "PIX", label: "Pix" },
  { value: "CREDIT_CARD", label: "Cartão de crédito" },
  { value: "DEBIT_CARD", label: "Cartão de débito" },
  { value: "CASH", label: "Dinheiro" },
  { value: "TRANSFER", label: "Transferência" },
];

export { PAYMENT_METHOD_LABELS } from "@/lib/finance/payment-method-labels";

const apiErrorSchema = z.object({
  error: z.object({
    message: z.string().optional(),
    details: z.array(z.object({ message: z.string().optional() })).optional(),
  }),
});

/** The most specific pt-BR message an API error carries, or `fallback`. */
export function extractApiErrorMessage(payload: unknown, fallback: string): string {
  const parsed = apiErrorSchema.safeParse(payload);
  if (!parsed.success) return fallback;
  const detail = parsed.data.error.details?.[0]?.message?.trim() ?? "";
  if (detail.length > 0) return detail;
  const message = parsed.data.error.message?.trim() ?? "";
  return message.length > 0 ? message : fallback;
}

/** Why an amount typed in reais is refused (`example` shows the format), or `undefined`. */
export function amountInputError(value: string, example: string): string | undefined {
  const cents = parseBrlAmountCents(value);
  if (cents === null) return `Informe um valor válido em reais (ex.: ${example}).`;
  if (cents > MAX_AMOUNT_CENTS) return `O valor máximo é ${formatBrl(MAX_AMOUNT_CENTS)}.`;
  return undefined;
}

/** Reads a JSON body, or `null` when the response has none. */
export async function readJson(response: Response): Promise<unknown> {
  return response.json().catch(() => null);
}

export function receiptHref(paymentId: string): string {
  return `/api/v1/finance/payments/${encodeURIComponent(paymentId)}/receipt`;
}

/** Today's date in Bahia as `YYYY-MM-DD`. */
export function getTodayBahiaDate(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Bahia",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const part = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((item) => item.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

/** A `YYYY-MM-DD` Bahia date as an instant at its noon, for date formatting. */
export function bahiaDateToInstant(dateBahia: string): Date {
  return new Date(`${dateBahia}T12:00:00-03:00`);
}

export function formatTimeBahia(isoDate: string): string {
  const parsed = new Date(isoDate);
  if (Number.isNaN(parsed.getTime())) return "--:--";
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Bahia",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(parsed);
}

export function formatCpf(cpf: string | null): string | null {
  if (cpf === null) return null;
  const digits = cpf.replace(/\D/g, "");
  if (digits.length !== 11) return cpf;
  return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9, 11)}`;
}

export function resolvePatientName(patient: PatientSearchItem): string {
  const social = patient.socialName?.trim() ?? "";
  return social.length > 0 ? social : patient.fullName.trim();
}
