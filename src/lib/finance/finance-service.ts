import { randomBytes } from "node:crypto";
import { and, asc, desc, eq, gte, lte } from "drizzle-orm";
import {
  appointments,
  encounters,
  patients,
  payments,
  servicePrices,
  specialties,
  users,
} from "@/db/schema";
import { extractPgErrorCode } from "@/db/pg-error";
import type { PaymentMethod } from "@/db/schema/enums";
import type { TenantScope } from "@/db/tenant-scope";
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

import {
  cancelPaymentSchema,
  createPaymentSchema,
  dailyPaymentsFilterSchema,
  FinanceConflictError,
  FinanceNotFoundError,
  paymentIdParamSchema,
  servicePriceUpsertSchema,
} from "./finance-schemas";
import type {
  CancelPaymentInput,
  CreatePaymentInput,
  DailyPaymentsFilterInput,
  DailyPaymentsReport,
  ExportedDailyCashflowCsv,
  PaymentDto,
  RenderedPaymentReceipt,
  ServicePriceDto,
  ServicePriceUpsertInput,
} from "./finance-schemas";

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
  return extractPgErrorCode(error) === "23505";
}

/**
 * Lists all configured private-billing service prices.
 * Strictly `SECRETARY` and `ADMIN` only.
 */
export async function listServicePrices(
  scope: TenantScope,
  actor: AuthActor,
): Promise<readonly ServicePriceDto[]> {
  assertFinanceAccess(actor, "read");

  return scope.run((tx) =>
    tx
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
      .orderBy(desc(servicePrices.isActive), asc(servicePrices.name)),
  );
}

/**
 * Creates or updates a private-billing service price (`ADMIN` only) and writes
 * a fail-closed `SERVICE_PRICE_UPDATED` audit event inside the same transaction.
 */
export async function createOrUpdateServicePrice(
  scope: TenantScope,
  actor: AuthActor,
  input: ServicePriceUpsertInput,
  clientMeta: RequestClientMetadata,
): Promise<ServicePriceDto> {
  assertAdminOnlyFinanceWrite(actor);

  const parsed = servicePriceUpsertSchema.parse(input);
  const specialtyId = parsed.specialtyId ?? null;

  try {
    return await scope.run(async (tx) => {
      // RLS confines the lookup to the active clinic: another clinic's specialty is not found.
      if (specialtyId !== null) {
        const [existingSpecialty] = await tx
          .select({ id: specialties.id })
          .from(specialties)
          .where(eq(specialties.id, specialtyId))
          .limit(1);

        if (existingSpecialty === undefined) {
          throw new FinanceNotFoundError("Especialidade não encontrada.");
        }
      }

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
  scope: TenantScope,
  actor: AuthActor,
  options: DailyPaymentsFilterInput = {},
  now: Date = new Date(),
): Promise<DailyPaymentsReport> {
  assertFinanceAccess(actor, "read");

  const parsed = dailyPaymentsFilterSchema.parse(options);
  const dateBahia = parsed.date ?? getTodayBahiaDateString(now);
  const { startUtc, endUtc } = getBahiaDayUtcRange(dateBahia);

  const rows = await scope.run((tx) =>
    tx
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
      .orderBy(desc(payments.paidAt), desc(payments.createdAt)),
  );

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
  scope: TenantScope,
  actor: AuthActor,
  input: CreatePaymentInput,
  clientMeta: RequestClientMetadata,
  now: Date = new Date(),
): Promise<PaymentDto> {
  assertFinanceAccess(actor, "create");

  const parsed = createPaymentSchema.parse(input);
  const appointmentId = parsed.appointmentId ?? null;
  const encounterId = parsed.encounterId ?? null;
  const notes = parsed.notes ?? null;

  // RLS confines every lookup to the active clinic: another clinic's ids are not found.
  const { patientRow, receiverRow } = await scope.run(async (tx) => {
    const [patient] = await tx
      .select({
        id: patients.id,
        fullName: patients.fullName,
        socialName: patients.socialName,
      })
      .from(patients)
      .where(eq(patients.id, parsed.patientId))
      .limit(1);

    if (patient === undefined) {
      throw new FinanceNotFoundError("Paciente não encontrado.");
    }

    if (appointmentId !== null) {
      const [apptRow] = await tx
        .select({ id: appointments.id })
        .from(appointments)
        .where(eq(appointments.id, appointmentId))
        .limit(1);
      if (apptRow === undefined) {
        throw new FinanceNotFoundError("Agendamento não encontrado.");
      }
    }

    if (encounterId !== null) {
      const [encRow] = await tx
        .select({ id: encounters.id })
        .from(encounters)
        .where(eq(encounters.id, encounterId))
        .limit(1);
      if (encRow === undefined) {
        throw new FinanceNotFoundError("Atendimento não encontrado.");
      }
    }

    const [receiver] = await tx
      .select({ fullName: users.fullName })
      .from(users)
      .where(eq(users.id, actor.userId))
      .limit(1);

    if (receiver === undefined) {
      throw new FinanceNotFoundError("Usuário recebedor não encontrado.");
    }

    return { patientRow: patient, receiverRow: receiver };
  });

  const maxAttempts = 5;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    // Receipt numbers are unique per clinic: a collision retries with a new number.
    const receiptNumber = generateReceiptNumber(now);
    try {
      return await scope.run(async (tx) => {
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
  scope: TenantScope,
  actor: AuthActor,
  id: string,
  input: CancelPaymentInput,
  clientMeta: RequestClientMetadata,
  now: Date = new Date(),
): Promise<PaymentDto> {
  assertFinanceAccess(actor, "update");

  const paymentId = paymentIdParamSchema.parse(id);
  const parsed = cancelPaymentSchema.parse(input);

  return scope.run(async (tx) => {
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
  scope: TenantScope,
  actor: AuthActor,
  options: DailyPaymentsFilterInput,
  clientMeta: RequestClientMetadata,
  now: Date = new Date(),
): Promise<ExportedDailyCashflowCsv> {
  const report = await listDailyPayments(scope, actor, options, now);
  const csv = formatDailyCashflowCsv(report);
  const filename = `clinica-chang-caixa-${report.dateBahia}.csv`;

  await scope.run((tx) =>
    recordAuditEvent(tx, {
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
    }),
  );

  return { report, csv, filename };
}

/**
 * Generates an official branded `RECIBO DE PAGAMENTO` PDF for a payment and
 * records a fail-closed `PAYMENT_RECEIPT_GENERATED` audit event.
 * Strictly `SECRETARY` and `ADMIN` only.
 */
export async function generatePaymentReceiptPdf(
  scope: TenantScope,
  actor: AuthActor,
  id: string,
  clientMeta: RequestClientMetadata,
): Promise<RenderedPaymentReceipt> {
  assertFinanceAccess(actor, "read");

  const paymentId = paymentIdParamSchema.parse(id);

  const { row, effectiveClinic } = await scope.run(async (tx) => {
    const [payment] = await tx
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

    if (payment === undefined) {
      throw new FinanceNotFoundError("Pagamento não encontrado.");
    }

    return { row: payment, effectiveClinic: await getClinicSettings(actor, tx) };
  });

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

  await scope.run((tx) =>
    recordAuditEvent(tx, {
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
    }),
  );

  return {
    bytes,
    fileName: `recibo-${row.receiptNumber}.pdf`,
    mimeType: "application/pdf",
    receiptNumber: row.receiptNumber,
  };
}
