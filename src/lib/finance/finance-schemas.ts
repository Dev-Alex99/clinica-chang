import { z } from "zod";
import { PAYMENT_METHODS } from "@/db/schema/enums";
import type { PaymentMethod, PaymentStatus } from "@/db/schema/enums";

// Boundary contracts of the private cashier (caixa particular): domain errors, Zod input
// schemas and the DTOs the finance service returns.

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function isValidCalendarDate(value: string): boolean {
  if (!DATE_PATTERN.test(value)) {
    return false;
  }
  const [yearStr, monthStr, dayStr] = value.split("-");
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);

  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
    return false;
  }

  const candidate = new Date(Date.UTC(year, month - 1, day));
  return (
    candidate.getUTCFullYear() === year &&
    candidate.getUTCMonth() === month - 1 &&
    candidate.getUTCDate() === day
  );
}

export class FinanceNotFoundError extends Error {
  public readonly statusCode = 404 as const;
  public readonly code = "NOT_FOUND" as const;
  public readonly userMessagePtBr: string;

  constructor(userMessagePtBr: string, message?: string) {
    super(message ?? userMessagePtBr);
    this.name = "FinanceNotFoundError";
    this.userMessagePtBr = userMessagePtBr;
  }
}

export class FinanceConflictError extends Error {
  public readonly statusCode = 409 as const;
  public readonly code = "CONFLICT" as const;
  public readonly userMessagePtBr: string;

  constructor(userMessagePtBr: string, message?: string) {
    super(message ?? userMessagePtBr);
    this.name = "FinanceConflictError";
    this.userMessagePtBr = userMessagePtBr;
  }
}

export const paymentIdParamSchema = z.string().uuid("Identificador de pagamento inválido.");

export const servicePriceUpsertSchema = z.object({
  id: z.string().uuid("Identificador de tabela de preço inválido.").optional(),
  name: z
    .string()
    .trim()
    .min(2, "Informe o nome do serviço (mínimo 2 caracteres).")
    .max(160, "Nome do serviço muito longo."),
  specialtyId: z.string().uuid("Especialidade inválida.").nullable().optional(),
  amountCents: z
    .number()
    .int("O valor deve ser informado em centavos (número inteiro).")
    .positive("O valor deve ser maior que zero.")
    .max(100_000_000, "Valor acima do limite permitido."),
  isActive: z.boolean().optional(),
});

export type ServicePriceUpsertInput = z.input<typeof servicePriceUpsertSchema>;

export const dailyPaymentsFilterSchema = z.object({
  date: z
    .string()
    .trim()
    .refine(isValidCalendarDate, {
      message: "Data inválida. Informe uma data válida no formato AAAA-MM-DD.",
    })
    .optional(),
});

export type DailyPaymentsFilterInput = z.input<typeof dailyPaymentsFilterSchema>;

export const createPaymentSchema = z.object({
  /** One per "Registrar pagamento" dialog: a retry after a lost response replays the payment. */
  idempotencyKey: z.string().uuid("Chave de idempotência inválida. Recarregue a página."),
  patientId: z.string().uuid("Identificador de paciente inválido."),
  appointmentId: z.string().uuid("Identificador de agendamento inválido.").nullable().optional(),
  encounterId: z.string().uuid("Identificador de atendimento inválido.").nullable().optional(),
  serviceName: z
    .string()
    .trim()
    .min(2, "Informe a descrição do serviço (mínimo 2 caracteres).")
    .max(200, "Descrição do serviço muito longa."),
  amountCents: z
    .number()
    .int("O valor deve ser informado em centavos (número inteiro).")
    .positive("O valor deve ser maior que zero.")
    .max(100_000_000, "Valor acima do limite permitido."),
  paymentMethod: z.enum(PAYMENT_METHODS, {
    errorMap: () => ({ message: "Forma de pagamento inválida." }),
  }),
  notes: z
    .string()
    .trim()
    .max(1000, "Observações muito longas.")
    .transform((value) => (value.length === 0 ? null : value))
    .nullable()
    .optional(),
});

export type CreatePaymentInput = z.input<typeof createPaymentSchema>;

export const cancelPaymentSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(3, "Informe o motivo do cancelamento (mínimo 3 caracteres).")
    .max(500, "Motivo do cancelamento muito longo."),
});

export type CancelPaymentInput = z.input<typeof cancelPaymentSchema>;

export interface ServicePriceDto {
  readonly id: string;
  readonly name: string;
  readonly specialtyId: string | null;
  readonly specialtyName: string | null;
  readonly amountCents: number;
  readonly isActive: boolean;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface PaymentDto {
  readonly id: string;
  readonly receiptNumber: string;
  readonly patientId: string;
  readonly patientDisplayName: string;
  readonly appointmentId: string | null;
  readonly encounterId: string | null;
  readonly serviceName: string;
  readonly amountCents: number;
  readonly paymentMethod: PaymentMethod;
  readonly status: PaymentStatus;
  readonly notes: string | null;
  readonly receivedByUserId: string;
  readonly receivedByName: string;
  readonly paidAt: Date;
  readonly cancelledAt: Date | null;
  readonly cancellationReason: string | null;
  readonly createdAt: Date;
}

export interface DailyCashflowSummary {
  readonly totalPaidCents: number;
  readonly countPaid: number;
  readonly countCancelled: number;
  readonly byMethod: Readonly<Record<PaymentMethod, number>>;
}

export interface DailyPaymentsReport {
  readonly dateBahia: string;
  readonly payments: readonly PaymentDto[];
  readonly summary: DailyCashflowSummary;
}

export interface ExportedDailyCashflowCsv {
  readonly report: DailyPaymentsReport;
  readonly csv: string;
  readonly filename: string;
}

export interface RenderedPaymentReceipt {
  readonly bytes: Uint8Array;
  readonly fileName: string;
  readonly mimeType: "application/pdf";
  readonly receiptNumber: string;
}
