import { randomBytes } from "node:crypto";
import { and, asc, desc, eq, gte, lte } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import type { AppDatabase } from "@/db";
import {
  appointments,
  encounters,
  patients,
  payments,
  servicePrices,
  specialties,
  users,
} from "@/db/schema";
import { PAYMENT_METHODS } from "@/db/schema/enums";
import type { PaymentMethod, PaymentStatus } from "@/db/schema/enums";
import { generateUuidV7 } from "@/db/uuid";
import { getClinicSettings } from "@/lib/admin/clinic-settings-service";
import { escapeCsvCell } from "@/lib/admin/reports-service";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import { AuthorizationError } from "@/lib/auth/rbac";
import { hasRole } from "@/lib/auth/roles";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import {
  formatBrlCents,
  PAYMENT_METHOD_LABELS_PT,
  PAYMENT_STATUS_LABELS_PT,
  renderPaymentReceiptPdf,
} from "./receipt-pdf";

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

function resolveActorRole(actor: AuthActor): string {
  return actor.activeRole ?? actor.roles[0] ?? "UNKNOWN";
}

function assertFinanceAccess(actor: AuthActor, action: "read" | "create" | "update"): void {
  const allowed =
    actor.isActive !== false &&
    (hasRole(actor, "SECRETARY") || hasRole(actor, "ADMIN"));

  if (!allowed) {
    throw new AuthorizationError({
      actorId: actor.userId,
      resource: "clinic_config",
      action,
      message: `Actor ${actor.userId} is not authorized for finance (${action})`,
      userMessagePtBr:
        "Acesso ao caixa particular restrito à Recepção (Secretaria) e Administração.",
    });
  }
}

function assertAdminOnlyFinanceWrite(actor: AuthActor): void {
  const allowed = actor.isActive !== false && hasRole(actor, "ADMIN");

  if (!allowed) {
    throw new AuthorizationError({
      actorId: actor.userId,
      resource: "clinic_config",
      action: "update",
      message: `Actor ${actor.userId} is not authorized to modify service prices`,
      userMessagePtBr:
        "Apenas administradores podem cadastrar ou alterar a tabela de preços.",
    });
  }
}

function getTodayBahiaDateString(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Bahia",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);

  const year = parts.find((p) => p.type === "year")?.value ?? "2026";
  const month = parts.find((p) => p.type === "month")?.value ?? "01";
  const day = parts.find((p) => p.type === "day")?.value ?? "01";
  return `${year}-${month}-${day}`;
}

function getBahiaDayUtcRange(dateBahia: string): {
  readonly startUtc: Date;
  readonly endUtc: Date;
} {
  // America/Bahia is permanently UTC-03:00 (no DST)
  return {
    startUtc: new Date(`${dateBahia}T00:00:00.000-03:00`),
    endUtc: new Date(`${dateBahia}T23:59:59.999-03:00`),
  };
}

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

function resolvePatientDisplayName(fullName: string, socialName: string | null): string {
  const social = socialName?.trim() ?? "";
  return social.length > 0 ? social : fullName.trim();
}

function generateReceiptNumber(now: Date): string {
  const compactDate = getTodayBahiaDateString(now).replace(/-/g, "");
  const suffix = randomBytes(2).toString("hex").toUpperCase();
  return `REC-${compactDate}-${suffix}`;
}

function isPgUniqueViolation(error: unknown): boolean {
  if (typeof error !== "object" || error === null) {
    return false;
  }
  const candidate = error as { code?: unknown; cause?: { code?: unknown } };
  return candidate.code === "23505" || candidate.cause?.code === "23505";
}

/**
 * Lists all configured private-billing service prices.
 * Strictly `SECRETARY` and `ADMIN` only.
 */
export async function listServicePrices(
  actor: AuthActor,
  db: AppDatabase = getDb(),
): Promise<readonly ServicePriceDto[]> {
  assertFinanceAccess(actor, "read");

  const rows = await db
    .select({
      id: servicePrices.id,
      name: servicePrices.name,
      specialtyId: servicePrices.specialtyId,
      specialtyName: specialties.namePt,
      amountCents: servicePrices.amountCents,
      isActive: servicePrices.isActive,
      createdAt: servicePrices.createdAt,
      updatedAt: servicePrices.updatedAt,
    })
    .from(servicePrices)
    .leftJoin(specialties, eq(servicePrices.specialtyId, specialties.id))
    .orderBy(desc(servicePrices.isActive), asc(servicePrices.name));

  return rows;
}

/**
 * Creates or updates a private-billing service price (`ADMIN` only) and writes
 * a fail-closed `SERVICE_PRICE_UPDATED` audit event inside the same transaction.
 */
export async function createOrUpdateServicePrice(
  actor: AuthActor,
  input: ServicePriceUpsertInput,
  clientMeta: RequestClientMetadata,
  db: AppDatabase = getDb(),
): Promise<ServicePriceDto> {
  assertAdminOnlyFinanceWrite(actor);

  const parsed = servicePriceUpsertSchema.parse(input);
  const specialtyId = parsed.specialtyId ?? null;

  if (specialtyId !== null) {
    const [existingSpecialty] = await db
      .select({ id: specialties.id })
      .from(specialties)
      .where(eq(specialties.id, specialtyId))
      .limit(1);

    if (existingSpecialty === undefined) {
      throw new FinanceNotFoundError("Especialidade não encontrada.");
    }
  }

  try {
    return await db.transaction(async (tx) => {
      const now = new Date();
      let savedRow:
        | {
            readonly id: string;
            readonly name: string;
            readonly specialtyId: string | null;
            readonly amountCents: number;
            readonly isActive: boolean;
            readonly createdAt: Date;
            readonly updatedAt: Date;
          }
        | undefined;
      let operation: "create" | "update";

      if (parsed.id !== undefined) {
        operation = "update";
        const [updated] = await tx
          .update(servicePrices)
          .set({
            name: parsed.name,
            specialtyId,
            amountCents: parsed.amountCents,
            ...(parsed.isActive !== undefined ? { isActive: parsed.isActive } : {}),
            updatedAt: now,
          })
          .where(eq(servicePrices.id, parsed.id))
          .returning({
            id: servicePrices.id,
            name: servicePrices.name,
            specialtyId: servicePrices.specialtyId,
            amountCents: servicePrices.amountCents,
            isActive: servicePrices.isActive,
            createdAt: servicePrices.createdAt,
            updatedAt: servicePrices.updatedAt,
          });

        if (updated === undefined) {
          throw new FinanceNotFoundError("Serviço da tabela de preços não encontrado.");
        }
        savedRow = updated;
      } else {
        operation = "create";
        const [created] = await tx
          .insert(servicePrices)
          .values({
            id: generateUuidV7(),
            name: parsed.name,
            specialtyId,
            amountCents: parsed.amountCents,
            isActive: parsed.isActive ?? true,
            createdAt: now,
            updatedAt: now,
          })
          .returning({
            id: servicePrices.id,
            name: servicePrices.name,
            specialtyId: servicePrices.specialtyId,
            amountCents: servicePrices.amountCents,
            isActive: servicePrices.isActive,
            createdAt: servicePrices.createdAt,
            updatedAt: servicePrices.updatedAt,
          });

        if (created === undefined) {
          throw new Error("Service price insert returned no row");
        }
        savedRow = created;
      }

      await recordAuditEvent(tx, {
        actorId: actor.userId,
        actorRole: resolveActorRole(actor),
        action: "SERVICE_PRICE_UPDATED",
        resourceType: "service_prices",
        resourceId: savedRow.id,
        patientId: null,
        ipAddress: clientMeta.ipAddress,
        userAgent: clientMeta.userAgent,
        metadata: {
          operation,
          amountCents: savedRow.amountCents,
          isActive: savedRow.isActive,
          specialtyId: savedRow.specialtyId,
        },
      });

      let specialtyName: string | null = null;
      if (savedRow.specialtyId !== null) {
        const [spec] = await tx
          .select({ name: specialties.namePt })
          .from(specialties)
          .where(eq(specialties.id, savedRow.specialtyId))
          .limit(1);
        specialtyName = spec?.name ?? null;
      }

      return {
        ...savedRow,
        specialtyName,
      };
    });
  } catch (error: unknown) {
    if (isPgUniqueViolation(error)) {
      throw new FinanceConflictError("Já existe um serviço cadastrado com este nome.");
    }
    throw error;
  }
}

/**
 * Lists all private payments for a given `America/Bahia` date (defaults to today)
 * along with totals grouped by payment method.
 * Strictly `SECRETARY` and `ADMIN` only.
 */
export async function listDailyPayments(
  actor: AuthActor,
  options: DailyPaymentsFilterInput = {},
  db: AppDatabase = getDb(),
  now: Date = new Date(),
): Promise<DailyPaymentsReport> {
  assertFinanceAccess(actor, "read");

  const parsed = dailyPaymentsFilterSchema.parse(options);
  const dateBahia = parsed.date ?? getTodayBahiaDateString(now);
  const { startUtc, endUtc } = getBahiaDayUtcRange(dateBahia);

  const rows = await db
    .select({
      id: payments.id,
      receiptNumber: payments.receiptNumber,
      patientId: payments.patientId,
      patientFullName: patients.fullName,
      patientSocialName: patients.socialName,
      appointmentId: payments.appointmentId,
      encounterId: payments.encounterId,
      serviceName: payments.serviceName,
      amountCents: payments.amountCents,
      paymentMethod: payments.paymentMethod,
      status: payments.status,
      notes: payments.notes,
      receivedByUserId: payments.receivedByUserId,
      receivedByName: users.fullName,
      paidAt: payments.paidAt,
      cancelledAt: payments.cancelledAt,
      cancellationReason: payments.cancellationReason,
      createdAt: payments.createdAt,
    })
    .from(payments)
    .innerJoin(patients, eq(payments.patientId, patients.id))
    .innerJoin(users, eq(payments.receivedByUserId, users.id))
    .where(and(gte(payments.paidAt, startUtc), lte(payments.paidAt, endUtc)))
    .orderBy(desc(payments.paidAt), desc(payments.createdAt));

  const byMethod: Record<PaymentMethod, number> = {
    PIX: 0,
    CREDIT_CARD: 0,
    DEBIT_CARD: 0,
    CASH: 0,
    TRANSFER: 0,
  };

  let totalPaidCents = 0;
  let countPaid = 0;
  let countCancelled = 0;

  const paymentDtos: PaymentDto[] = rows.map((row) => {
    if (row.status === "PAID") {
      totalPaidCents += row.amountCents;
      countPaid += 1;
      byMethod[row.paymentMethod] += row.amountCents;
    } else if (row.status === "CANCELLED") {
      countCancelled += 1;
    }

    return {
      id: row.id,
      receiptNumber: row.receiptNumber,
      patientId: row.patientId,
      patientDisplayName: resolvePatientDisplayName(
        row.patientFullName,
        row.patientSocialName,
      ),
      appointmentId: row.appointmentId,
      encounterId: row.encounterId,
      serviceName: row.serviceName,
      amountCents: row.amountCents,
      paymentMethod: row.paymentMethod,
      status: row.status,
      notes: row.notes,
      receivedByUserId: row.receivedByUserId,
      receivedByName: row.receivedByName,
      paidAt: row.paidAt,
      cancelledAt: row.cancelledAt,
      cancellationReason: row.cancellationReason,
      createdAt: row.createdAt,
    };
  });

  return {
    dateBahia,
    payments: paymentDtos,
    summary: {
      totalPaidCents,
      countPaid,
      countCancelled,
      byMethod,
    },
  };
}

/**
 * Records a private payment atomically with a clean `REC-YYYYMMDD-XXXX` receipt number
 * and a fail-closed `PAYMENT_RECORDED` audit event.
 * Strictly `SECRETARY` and `ADMIN` only.
 */
export async function createPayment(
  actor: AuthActor,
  input: CreatePaymentInput,
  clientMeta: RequestClientMetadata,
  db: AppDatabase = getDb(),
  now: Date = new Date(),
): Promise<PaymentDto> {
  assertFinanceAccess(actor, "create");

  const parsed = createPaymentSchema.parse(input);
  const appointmentId = parsed.appointmentId ?? null;
  const encounterId = parsed.encounterId ?? null;
  const notes = parsed.notes ?? null;

  const [patientRow] = await db
    .select({
      id: patients.id,
      fullName: patients.fullName,
      socialName: patients.socialName,
    })
    .from(patients)
    .where(eq(patients.id, parsed.patientId))
    .limit(1);

  if (patientRow === undefined) {
    throw new FinanceNotFoundError("Paciente não encontrado.");
  }

  if (appointmentId !== null) {
    const [apptRow] = await db
      .select({ id: appointments.id })
      .from(appointments)
      .where(eq(appointments.id, appointmentId))
      .limit(1);
    if (apptRow === undefined) {
      throw new FinanceNotFoundError("Agendamento não encontrado.");
    }
  }

  if (encounterId !== null) {
    const [encRow] = await db
      .select({ id: encounters.id })
      .from(encounters)
      .where(eq(encounters.id, encounterId))
      .limit(1);
    if (encRow === undefined) {
      throw new FinanceNotFoundError("Atendimento não encontrado.");
    }
  }

  const [receiverRow] = await db
    .select({ fullName: users.fullName })
    .from(users)
    .where(eq(users.id, actor.userId))
    .limit(1);

  if (receiverRow === undefined) {
    throw new FinanceNotFoundError("Usuário recebedor não encontrado.");
  }

  const maxAttempts = 5;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const receiptNumber = generateReceiptNumber(now);
    try {
      return await db.transaction(async (tx) => {
        const [created] = await tx
          .insert(payments)
          .values({
            id: generateUuidV7(),
            receiptNumber,
            patientId: parsed.patientId,
            appointmentId,
            encounterId,
            serviceName: parsed.serviceName,
            amountCents: parsed.amountCents,
            paymentMethod: parsed.paymentMethod,
            status: "PAID",
            notes,
            receivedByUserId: actor.userId,
            paidAt: now,
            createdAt: now,
          })
          .returning();

        if (created === undefined) {
          throw new Error("Payment insert returned no row");
        }

        await recordAuditEvent(tx, {
          actorId: actor.userId,
          actorRole: resolveActorRole(actor),
          action: "PAYMENT_RECORDED",
          resourceType: "payments",
          resourceId: created.id,
          patientId: created.patientId,
          ipAddress: clientMeta.ipAddress,
          userAgent: clientMeta.userAgent,
          metadata: {
            receiptNumber: created.receiptNumber,
            amountCents: created.amountCents,
            paymentMethod: created.paymentMethod,
          },
        });

        return {
          id: created.id,
          receiptNumber: created.receiptNumber,
          patientId: created.patientId,
          patientDisplayName: resolvePatientDisplayName(
            patientRow.fullName,
            patientRow.socialName,
          ),
          appointmentId: created.appointmentId,
          encounterId: created.encounterId,
          serviceName: created.serviceName,
          amountCents: created.amountCents,
          paymentMethod: created.paymentMethod,
          status: created.status,
          notes: created.notes,
          receivedByUserId: created.receivedByUserId,
          receivedByName: receiverRow.fullName,
          paidAt: created.paidAt,
          cancelledAt: created.cancelledAt,
          cancellationReason: created.cancellationReason,
          createdAt: created.createdAt,
        };
      });
    } catch (error: unknown) {
      if (isPgUniqueViolation(error) && attempt < maxAttempts) {
        continue;
      }
      throw error;
    }
  }

  throw new Error("Could not generate a unique receipt number");
}

/**
 * Cancels an existing payment (`status = 'CANCELLED'`) with mandatory reason
 * and writes a fail-closed `PAYMENT_CANCELLED` audit event inside the same transaction.
 * Strictly `SECRETARY` and `ADMIN` only.
 */
export async function cancelPayment(
  actor: AuthActor,
  id: string,
  input: CancelPaymentInput,
  clientMeta: RequestClientMetadata,
  db: AppDatabase = getDb(),
  now: Date = new Date(),
): Promise<PaymentDto> {
  assertFinanceAccess(actor, "update");

  const paymentId = paymentIdParamSchema.parse(id);
  const parsed = cancelPaymentSchema.parse(input);

  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select({
        id: payments.id,
        receiptNumber: payments.receiptNumber,
        patientId: payments.patientId,
        patientFullName: patients.fullName,
        patientSocialName: patients.socialName,
        receivedByName: users.fullName,
        status: payments.status,
        amountCents: payments.amountCents,
      })
      .from(payments)
      .innerJoin(patients, eq(payments.patientId, patients.id))
      .innerJoin(users, eq(payments.receivedByUserId, users.id))
      .where(eq(payments.id, paymentId))
      .limit(1);

    if (existing === undefined) {
      throw new FinanceNotFoundError("Pagamento não encontrado.");
    }

    if (existing.status === "CANCELLED") {
      throw new FinanceConflictError("Este pagamento já foi cancelado.");
    }

    const [updated] = await tx
      .update(payments)
      .set({
        status: "CANCELLED",
        cancelledAt: now,
        cancellationReason: parsed.reason,
      })
      .where(and(eq(payments.id, paymentId), eq(payments.status, "PAID")))
      .returning();

    if (updated === undefined) {
      throw new FinanceConflictError("Este pagamento já foi cancelado.");
    }

    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      action: "PAYMENT_CANCELLED",
      resourceType: "payments",
      resourceId: updated.id,
      patientId: updated.patientId,
      ipAddress: clientMeta.ipAddress,
      userAgent: clientMeta.userAgent,
      metadata: {
        receiptNumber: updated.receiptNumber,
        previousStatus: existing.status,
        amountCents: updated.amountCents,
      },
    });

    return {
      id: updated.id,
      receiptNumber: updated.receiptNumber,
      patientId: updated.patientId,
      patientDisplayName: resolvePatientDisplayName(
        existing.patientFullName,
        existing.patientSocialName,
      ),
      appointmentId: updated.appointmentId,
      encounterId: updated.encounterId,
      serviceName: updated.serviceName,
      amountCents: updated.amountCents,
      paymentMethod: updated.paymentMethod,
      status: updated.status,
      notes: updated.notes,
      receivedByUserId: updated.receivedByUserId,
      receivedByName: existing.receivedByName,
      paidAt: updated.paidAt,
      cancelledAt: updated.cancelledAt,
      cancellationReason: updated.cancellationReason,
      createdAt: updated.createdAt,
    };
  });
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
        escapeCsvCell(PAYMENT_METHOD_LABELS_PT[payment.paymentMethod]),
        escapeCsvCell(formatBrlCents(payment.amountCents)),
        escapeCsvCell(PAYMENT_STATUS_LABELS_PT[payment.status]),
        escapeCsvCell(payment.receivedByName),
      ].join(";"),
    );
  }

  lines.push(
    [
      escapeCsvCell("TOTAL PAGO"),
      escapeCsvCell(report.dateBahia),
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

/**
 * Exports the daily cashflow CSV for `SECRETARY` or `ADMIN` and writes a
 * fail-closed `FINANCE_REPORT_EXPORTED` audit event.
 */
export async function exportDailyCashflowCsv(
  actor: AuthActor,
  options: DailyPaymentsFilterInput,
  clientMeta: RequestClientMetadata,
  db: AppDatabase = getDb(),
  now: Date = new Date(),
): Promise<ExportedDailyCashflowCsv> {
  const report = await listDailyPayments(actor, options, db, now);
  const csv = formatDailyCashflowCsv(report);
  const filename = `clinica-chang-caixa-${report.dateBahia}.csv`;

  await recordAuditEvent(db, {
    actorId: actor.userId,
    actorRole: resolveActorRole(actor),
    action: "FINANCE_REPORT_EXPORTED",
    resourceType: "payments",
    resourceId: null,
    patientId: null,
    ipAddress: clientMeta.ipAddress,
    userAgent: clientMeta.userAgent,
    metadata: {
      dateBahia: report.dateBahia,
      format: "csv",
      countPaid: report.summary.countPaid,
      totalPaidCents: report.summary.totalPaidCents,
    },
  });

  return { report, csv, filename };
}

/**
 * Generates an official branded `RECIBO DE PAGAMENTO` PDF for a payment and
 * records a fail-closed `PAYMENT_RECEIPT_GENERATED` audit event.
 * Strictly `SECRETARY` and `ADMIN` only.
 */
export async function generatePaymentReceiptPdf(
  actor: AuthActor,
  id: string,
  clientMeta: RequestClientMetadata,
  db: AppDatabase = getDb(),
): Promise<RenderedPaymentReceipt> {
  assertFinanceAccess(actor, "read");

  const paymentId = paymentIdParamSchema.parse(id);

  const [row] = await db
    .select({
      id: payments.id,
      receiptNumber: payments.receiptNumber,
      patientId: payments.patientId,
      patientFullName: patients.fullName,
      patientSocialName: patients.socialName,
      patientCpf: patients.cpf,
      serviceName: payments.serviceName,
      amountCents: payments.amountCents,
      paymentMethod: payments.paymentMethod,
      status: payments.status,
      notes: payments.notes,
      paidAt: payments.paidAt,
      cancelledAt: payments.cancelledAt,
      cancellationReason: payments.cancellationReason,
      receivedByName: users.fullName,
    })
    .from(payments)
    .innerJoin(patients, eq(payments.patientId, patients.id))
    .innerJoin(users, eq(payments.receivedByUserId, users.id))
    .where(eq(payments.id, paymentId))
    .limit(1);

  if (row === undefined) {
    throw new FinanceNotFoundError("Pagamento não encontrado.");
  }

  const effectiveClinic = await getClinicSettings(actor, db);

  const bytes = await renderPaymentReceiptPdf({
    receiptNumber: row.receiptNumber,
    serviceName: row.serviceName,
    amountCents: row.amountCents,
    paymentMethod: row.paymentMethod,
    status: row.status,
    notes: row.notes,
    paidAt: row.paidAt,
    cancelledAt: row.cancelledAt,
    cancellationReason: row.cancellationReason,
    patient: {
      fullName: row.patientFullName,
      socialName: row.patientSocialName,
      cpf: row.patientCpf,
    },
    receivedByName: row.receivedByName,
    clinic: {
      clinicName: effectiveClinic.clinicName,
      address: effectiveClinic.address,
      city: effectiveClinic.city,
      phone: effectiveClinic.phone,
      email: effectiveClinic.email,
      cnpj: effectiveClinic.cnpj,
      cnes: effectiveClinic.cnes,
    },
  });

  await recordAuditEvent(db, {
    actorId: actor.userId,
    actorRole: resolveActorRole(actor),
    action: "PAYMENT_RECEIPT_GENERATED",
    resourceType: "payments",
    resourceId: row.id,
    patientId: row.patientId,
    ipAddress: clientMeta.ipAddress,
    userAgent: clientMeta.userAgent,
    metadata: {
      receiptNumber: row.receiptNumber,
    },
  });

  return {
    bytes,
    fileName: `recibo-${row.receiptNumber}.pdf`,
    mimeType: "application/pdf",
    receiptNumber: row.receiptNumber,
  };
}
