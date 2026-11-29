import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { and, desc, eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AppDatabase } from "@/db";
import * as schema from "@/db/schema";
import {
  auditLogs,
  patients,
  payments,
  servicePrices,
  specialties,
  userRoles,
  users,
} from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import { AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import {
  cancelPayment,
  createOrUpdateServicePrice,
  createPayment,
  exportDailyCashflowCsv,
  FinanceConflictError,
  formatDailyCashflowCsv,
  generatePaymentReceiptPdf,
  listDailyPayments,
  listServicePrices,
} from "./finance-service";
import type { DailyPaymentsReport } from "./finance-service";

function readLocalEnvFile(): Record<string, string> {
  const envPath = resolve(process.cwd(), ".env");
  if (!existsSync(envPath)) {
    return {};
  }

  const parsed: Record<string, string> = {};
  const lines = readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (line.length === 0 || line.startsWith("#")) {
      continue;
    }

    const eqIndex = line.indexOf("=");
    if (eqIndex <= 0) {
      continue;
    }

    const key = line.slice(0, eqIndex).trim();
    const value = line.slice(eqIndex + 1).trim();
    parsed[key] = value;
  }

  return parsed;
}

function resolveTestDatabaseUrl(): string {
  const fileEnv = readLocalEnvFile();
  const explicitTestUrl = process.env.DATABASE_URL_TEST ?? fileEnv.DATABASE_URL_TEST;
  if (explicitTestUrl !== undefined && explicitTestUrl.length > 0) {
    return explicitTestUrl;
  }

  const baseUrl = process.env.DATABASE_URL ?? fileEnv.DATABASE_URL;
  if (baseUrl === undefined || baseUrl.length === 0) {
    throw new Error(
      "Neither DATABASE_URL_TEST nor DATABASE_URL is configured for integration tests",
    );
  }

  const url = new URL(baseUrl);
  url.pathname = "/clinica_chang_test";
  return url.toString();
}

describe("Finance (Caixa Particular) service integration tests", () => {
  let pool: Pool;
  let db: AppDatabase;

  const runSuffix = generateUuidV7().replace(/-/g, "").slice(-10);
  const testDate = "2026-10-18";
  const paidAtMorning = new Date(`${testDate}T09:15:00.000-03:00`);
  const paidAtMidday = new Date(`${testDate}T11:30:00.000-03:00`);
  const paidAtAfternoon = new Date(`${testDate}T15:45:00.000-03:00`);

  let adminActor: AuthActor;
  let secretaryActor: AuthActor;
  let doctorActor: AuthActor;
  let psychologistActor: AuthActor;

  let specialtyId: string;
  let patientId: string;

  const createdUserIds: string[] = [];
  const createdPriceIds: string[] = [];
  const createdPaymentIds: string[] = [];

  const clientMeta: RequestClientMetadata = {
    ipAddress: "127.0.0.1",
    userAgent: "vitest-finance-service",
  };

  beforeAll(async () => {
    pool = new Pool({
      connectionString: resolveTestDatabaseUrl(),
    });
    db = drizzle(pool, { schema });

    const adminUserId = generateUuidV7();
    const secretaryUserId = generateUuidV7();
    const doctorUserId = generateUuidV7();
    const psychUserId = generateUuidV7();

    specialtyId = generateUuidV7();
    patientId = generateUuidV7();

    createdUserIds.push(adminUserId, secretaryUserId, doctorUserId, psychUserId);

    await db.insert(users).values([
      {
        id: adminUserId,
        email: `admin-fin-${runSuffix}@clinica-chang.test`,
        passwordHash: "hash-placeholder",
        fullName: `Admin Financeiro ${runSuffix}`,
        isActive: true,
      },
      {
        id: secretaryUserId,
        email: `sec-fin-${runSuffix}@clinica-chang.test`,
        passwordHash: "hash-placeholder",
        fullName: `Secretária Caixa ${runSuffix}`,
        isActive: true,
      },
      {
        id: doctorUserId,
        email: `doc-fin-${runSuffix}@clinica-chang.test`,
        passwordHash: "hash-placeholder",
        fullName: `Dr. Médico Restrito ${runSuffix}`,
        isActive: true,
      },
      {
        id: psychUserId,
        email: `psy-fin-${runSuffix}@clinica-chang.test`,
        passwordHash: "hash-placeholder",
        fullName: `Psi. Psicóloga Restrita ${runSuffix}`,
        isActive: true,
      },
    ]);

    await db.insert(userRoles).values([
      { userId: adminUserId, role: "ADMIN" },
      { userId: secretaryUserId, role: "SECRETARY" },
      { userId: doctorUserId, role: "DOCTOR" },
      { userId: psychUserId, role: "PSYCHOLOGIST" },
    ]);

    await db.insert(specialties).values({
      id: specialtyId,
      code: `FIN_SPEC_${runSuffix.toUpperCase()}`,
      namePt: `Clínica Geral ${runSuffix}`,
      recordDomain: "MEDICAL",
      defaultDurationMin: 30,
      isActive: true,
    });

    await db.insert(patients).values({
      id: patientId,
      fullName: `Maria Souza Particular ${runSuffix}`,
      socialName: null,
      cpf: null,
      birthDate: "1988-06-20",
      biologicalSex: "FEMALE",
      phone: "73999887766",
      createdBy: secretaryUserId,
    });

    adminActor = {
      userId: adminUserId,
      roles: ["ADMIN"],
      activeRole: "ADMIN",
      isActive: true,
      professionalId: null,
      councilType: null,
      councilNumber: null,
    };

    secretaryActor = {
      userId: secretaryUserId,
      roles: ["SECRETARY"],
      activeRole: "SECRETARY",
      isActive: true,
      professionalId: null,
      councilType: null,
      councilNumber: null,
    };

    doctorActor = {
      userId: doctorUserId,
      roles: ["DOCTOR"],
      activeRole: "DOCTOR",
      isActive: true,
      professionalId: generateUuidV7(),
      councilType: "CRM",
      councilNumber: "12345",
      councilActive: true,
    };

    psychologistActor = {
      userId: psychUserId,
      roles: ["PSYCHOLOGIST"],
      activeRole: "PSYCHOLOGIST",
      isActive: true,
      professionalId: generateUuidV7(),
      councilType: "CRP",
      councilNumber: "03/12345",
      councilActive: true,
    };
  });

  afterAll(async () => {
    if (createdPaymentIds.length > 0) {
      await db.delete(payments).where(inArray(payments.id, createdPaymentIds));
    }
    if (createdPriceIds.length > 0) {
      await db.delete(servicePrices).where(inArray(servicePrices.id, createdPriceIds));
    }
    await db.delete(specialties).where(eq(specialties.id, specialtyId));
    if (createdUserIds.length > 0) {
      await db.delete(userRoles).where(inArray(userRoles.userId, createdUserIds));
      // audit_logs is append-only (PostgreSQL trigger blocks DELETE), so we keep
      // audited users/patients intact and delete only non-audited test users.
      const nonAuditedUsers = createdUserIds.filter(
        (id) => id !== adminActor.userId && id !== secretaryActor.userId,
      );
      if (nonAuditedUsers.length > 0) {
        await db.delete(users).where(inArray(users.id, nonAuditedUsers));
      }
    }
    await pool.end();
  });

  it("allows ADMIN to create and update service prices with SERVICE_PRICE_UPDATED audit, and SECRETARY to read only", async () => {
    const created = await createOrUpdateServicePrice(
      adminActor,
      {
        name: `Consulta Particular ${runSuffix}`,
        specialtyId,
        amountCents: 25000,
        isActive: true,
      },
      clientMeta,
      db,
    );
    createdPriceIds.push(created.id);

    expect(created.amountCents).toBe(25000);
    expect(created.specialtyId).toBe(specialtyId);
    expect(created.isActive).toBe(true);

    const updated = await createOrUpdateServicePrice(
      adminActor,
      {
        id: created.id,
        name: `Consulta Particular Atualizada ${runSuffix}`,
        specialtyId,
        amountCents: 28000,
        isActive: true,
      },
      clientMeta,
      db,
    );

    expect(updated.id).toBe(created.id);
    expect(updated.amountCents).toBe(28000);

    const pricesForSecretary = await listServicePrices(secretaryActor, db);
    expect(pricesForSecretary.some((p) => p.id === created.id && p.amountCents === 28000)).toBe(
      true,
    );

    // SECRETARY cannot write service prices
    await expect(
      createOrUpdateServicePrice(
        secretaryActor,
        { name: `Tentativa Sec ${runSuffix}`, amountCents: 10000 },
        clientMeta,
        db,
      ),
    ).rejects.toBeInstanceOf(AuthorizationError);

    const auditRows = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.resourceType, "service_prices"),
          eq(auditLogs.resourceId, created.id),
          eq(auditLogs.action, "SERVICE_PRICE_UPDATED"),
        ),
      );
    expect(auditRows.length).toBeGreaterThanOrEqual(2);
  });

  it("records payments as SECRETARY, computes daily totals by method, generates branded PDF receipt, cancels payment, and exports CSV", async () => {
    const pixPayment = await createPayment(
      secretaryActor,
      {
        patientId,
        serviceName: "Consulta Clínica Geral",
        amountCents: 25000,
        paymentMethod: "PIX",
        notes: "Pagamento via QR Code",
      },
      clientMeta,
      db,
      paidAtMorning,
    );
    createdPaymentIds.push(pixPayment.id);

    expect(pixPayment.receiptNumber).toMatch(/^REC-20261018-[0-9A-F]{4}$/);
    expect(pixPayment.status).toBe("PAID");
    expect(pixPayment.amountCents).toBe(25000);

    const cardPayment = await createPayment(
      secretaryActor,
      {
        patientId,
        serviceName: "Ultrassonografia Abdominal Total",
        amountCents: 18050,
        paymentMethod: "CREDIT_CARD",
      },
      clientMeta,
      db,
      paidAtMidday,
    );
    createdPaymentIds.push(cardPayment.id);

    const cashPayment = await createPayment(
      secretaryActor,
      {
        patientId,
        serviceName: "Retorno Particular",
        amountCents: 10000,
        paymentMethod: "CASH",
      },
      clientMeta,
      db,
      paidAtAfternoon,
    );
    createdPaymentIds.push(cashPayment.id);

    // Verify daily totals before cancellation
    const reportBefore = await listDailyPayments(
      secretaryActor,
      { date: testDate },
      db,
      paidAtAfternoon,
    );
    expect(reportBefore.dateBahia).toBe(testDate);
    expect(reportBefore.summary.countPaid).toBe(3);
    expect(reportBefore.summary.countCancelled).toBe(0);
    expect(reportBefore.summary.totalPaidCents).toBe(53050);
    expect(reportBefore.summary.byMethod.PIX).toBe(25000);
    expect(reportBefore.summary.byMethod.CREDIT_CARD).toBe(18050);
    expect(reportBefore.summary.byMethod.CASH).toBe(10000);
    expect(reportBefore.summary.byMethod.DEBIT_CARD).toBe(0);
    expect(reportBefore.summary.byMethod.TRANSFER).toBe(0);

    // Generate branded PDF receipt
    const receipt = await generatePaymentReceiptPdf(
      secretaryActor,
      pixPayment.id,
      clientMeta,
      db,
    );
    expect(receipt.mimeType).toBe("application/pdf");
    expect(receipt.fileName).toBe(`recibo-${pixPayment.receiptNumber}.pdf`);
    const pdfHeader = Buffer.from(receipt.bytes.slice(0, 5)).toString("ascii");
    expect(pdfHeader).toBe("%PDF-");
    expect(receipt.bytes.byteLength).toBeGreaterThan(1000);

    // Cancel cash payment & check audit log
    const cancelled = await cancelPayment(
      secretaryActor,
      cashPayment.id,
      { reason: "Lançamento em duplicidade na recepção" },
      clientMeta,
      db,
      paidAtAfternoon,
    );
    expect(cancelled.status).toBe("CANCELLED");
    expect(cancelled.cancelledAt).not.toBeNull();
    expect(cancelled.cancellationReason).toBe("Lançamento em duplicidade na recepção");

    // Double cancellation rejected with 409
    await expect(
      cancelPayment(
        secretaryActor,
        cashPayment.id,
        { reason: "Segunda tentativa" },
        clientMeta,
        db,
      ),
    ).rejects.toBeInstanceOf(FinanceConflictError);

    // Daily summary after cancellation excludes cancelled amount
    const reportAfter = await listDailyPayments(
      adminActor,
      { date: testDate },
      db,
      paidAtAfternoon,
    );
    expect(reportAfter.summary.countPaid).toBe(2);
    expect(reportAfter.summary.countCancelled).toBe(1);
    expect(reportAfter.summary.totalPaidCents).toBe(43050);
    expect(reportAfter.summary.byMethod.CASH).toBe(0);

    // Verify audit logs for PAYMENT_RECORDED, PAYMENT_RECEIPT_GENERATED, PAYMENT_CANCELLED
    const paymentAuditRows = await db
      .select({ action: auditLogs.action, resourceId: auditLogs.resourceId })
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.resourceType, "payments"),
          inArray(auditLogs.resourceId, [pixPayment.id, cashPayment.id]),
        ),
      )
      .orderBy(desc(auditLogs.createdAt));

    const actions = paymentAuditRows.map((row) => row.action);
    expect(actions).toContain("PAYMENT_RECORDED");
    expect(actions).toContain("PAYMENT_RECEIPT_GENERATED");
    expect(actions).toContain("PAYMENT_CANCELLED");

    // Export CSV
    const exported = await exportDailyCashflowCsv(
      secretaryActor,
      { date: testDate },
      clientMeta,
      db,
      paidAtAfternoon,
    );
    expect(exported.filename).toBe(`clinica-chang-caixa-${testDate}.csv`);
    expect(exported.csv.startsWith("\uFEFF")).toBe(true);
    expect(exported.csv).toContain(
      "Recibo;Data/Hora;Paciente;Serviço;Forma de Pagamento;Valor (R$);Status;Recebido por",
    );
    expect(exported.csv).toContain("R$ 250,00");
    expect(exported.csv).toContain("R$ 180,50");
    expect(exported.csv).toContain("Cartão de Crédito");
    expect(exported.csv).toContain("Cancelado");
    expect(exported.csv).toContain("R$ 430,50");
  });

  it("neutralizes CSV formula-injection cells in formatDailyCashflowCsv", () => {
    const syntheticReport: DailyPaymentsReport = {
      dateBahia: testDate,
      payments: [
        {
          id: generateUuidV7(),
          receiptNumber: "REC-20261018-ABCD",
          patientId,
          patientDisplayName: "=CMD|' /C calc'!A0",
          appointmentId: null,
          encounterId: null,
          serviceName: "+Consulta Especial; VIP",
          amountCents: 15000,
          paymentMethod: "PIX",
          status: "PAID",
          notes: null,
          receivedByUserId: secretaryActor.userId,
          receivedByName: "@Secretaria",
          paidAt: paidAtMorning,
          cancelledAt: null,
          cancellationReason: null,
          createdAt: paidAtMorning,
        },
      ],
      summary: {
        totalPaidCents: 15000,
        countPaid: 1,
        countCancelled: 0,
        byMethod: {
          PIX: 15000,
          CREDIT_CARD: 0,
          DEBIT_CARD: 0,
          CASH: 0,
          TRANSFER: 0,
        },
      },
    };

    const csv = formatDailyCashflowCsv(syntheticReport);
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv).toContain("'=CMD|' /C calc'!A0");
    expect(csv).toContain("\"' +Consulta Especial; VIP\"".replace("' +", "'+"));
    expect(csv).toContain("'@Secretaria");
  });

  it("returns 403 AuthorizationError for DOCTOR-only and PSYCHOLOGIST-only actors across all finance operations", async () => {
    const paymentIdForTest = createdPaymentIds[0] ?? generateUuidV7();

    for (const restrictedActor of [doctorActor, psychologistActor]) {
      await expect(listServicePrices(restrictedActor, db)).rejects.toBeInstanceOf(
        AuthorizationError,
      );
      await expect(
        createOrUpdateServicePrice(
          restrictedActor,
          { name: "Bloqueado", amountCents: 10000 },
          clientMeta,
          db,
        ),
      ).rejects.toBeInstanceOf(AuthorizationError);
      await expect(
        listDailyPayments(restrictedActor, { date: testDate }, db),
      ).rejects.toBeInstanceOf(AuthorizationError);
      await expect(
        createPayment(
          restrictedActor,
          {
            patientId,
            serviceName: "Bloqueado",
            amountCents: 10000,
            paymentMethod: "PIX",
          },
          clientMeta,
          db,
        ),
      ).rejects.toBeInstanceOf(AuthorizationError);
      await expect(
        cancelPayment(restrictedActor, paymentIdForTest, { reason: "Bloqueado" }, clientMeta, db),
      ).rejects.toBeInstanceOf(AuthorizationError);
      await expect(
        generatePaymentReceiptPdf(restrictedActor, paymentIdForTest, clientMeta, db),
      ).rejects.toBeInstanceOf(AuthorizationError);
    }
  });
});
