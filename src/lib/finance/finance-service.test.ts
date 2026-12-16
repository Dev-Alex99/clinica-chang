import { and, desc, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auditLogs } from "@/db/schema";
import type { TenantScope } from "@/db/tenant-scope";
import { generateUuidV7 } from "@/db/uuid";
import { AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { TestDatabases } from "@/test/test-clinic";
import {
  cancelPayment,
  createOrUpdateServicePrice,
  createPayment,
  exportDailyCashflowCsv,
  formatDailyCashflowCsv,
  generatePaymentReceiptPdf,
  listDailyPayments,
  listServicePrices,
} from "./finance-service";
import { FinanceConflictError } from "./finance-schemas";
import type { DailyPaymentsReport } from "./finance-schemas";

function staffActor(userId: string, role: "ADMIN" | "SECRETARY"): AuthActor {
  return {
    userId,
    roles: [role],
    activeRole: role,
    isActive: true,
    professionalId: null,
    councilType: null,
    councilNumber: null,
  };
}

describe("Finance (Caixa Particular) service integration tests", () => {
  let databases: TestDatabases;
  let scope: TenantScope;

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

  const createdPaymentIds: string[] = [];

  const clientMeta: RequestClientMetadata = {
    ipAddress: "127.0.0.1",
    userAgent: "vitest-finance-service",
  };

  beforeAll(async () => {
    databases = openTestDatabases();
    const clinic = await createTestClinic(databases);
    scope = clinic.scope;

    adminActor = staffActor(await clinic.fixtures.user({ roles: ["ADMIN"] }), "ADMIN");
    secretaryActor = staffActor(await clinic.fixtures.user({ roles: ["SECRETARY"] }), "SECRETARY");
    specialtyId = await clinic.fixtures.specialty();
    patientId = await clinic.fixtures.patient();

    const doctor = await clinic.fixtures.professional({ councilType: "CRM" });
    doctorActor = {
      userId: doctor.userId,
      roles: ["DOCTOR"],
      activeRole: "DOCTOR",
      isActive: true,
      professionalId: doctor.professionalId,
      councilType: "CRM",
      councilNumber: "12345",
      councilActive: true,
    };

    const psychologist = await clinic.fixtures.professional({ councilType: "CRP" });
    psychologistActor = {
      userId: psychologist.userId,
      roles: ["PSYCHOLOGIST"],
      activeRole: "PSYCHOLOGIST",
      isActive: true,
      professionalId: psychologist.professionalId,
      councilType: "CRP",
      councilNumber: "03/12345",
      councilActive: true,
    };
  });

  afterAll(async () => {
    await databases.end();
  });

  it("allows ADMIN to create and update service prices with SERVICE_PRICE_UPDATED audit, and SECRETARY to read only", async () => {
    const created = await createOrUpdateServicePrice(
      scope,
      adminActor,
      {
        name: `Consulta Particular ${runSuffix}`,
        specialtyId,
        amountCents: 25000,
        isActive: true,
      },
      clientMeta,
    );

    expect(created.amountCents).toBe(25000);
    expect(created.specialtyId).toBe(specialtyId);
    expect(created.isActive).toBe(true);

    const updated = await createOrUpdateServicePrice(
      scope,
      adminActor,
      {
        id: created.id,
        name: `Consulta Particular Atualizada ${runSuffix}`,
        specialtyId,
        amountCents: 28000,
        isActive: true,
      },
      clientMeta,
    );

    expect(updated.id).toBe(created.id);
    expect(updated.amountCents).toBe(28000);

    const pricesForSecretary = await listServicePrices(scope, secretaryActor);
    expect(pricesForSecretary.some((p) => p.id === created.id && p.amountCents === 28000)).toBe(
      true,
    );

    // SECRETARY cannot write service prices
    await expect(
      createOrUpdateServicePrice(
        scope,
        secretaryActor,
        { name: `Tentativa Sec ${runSuffix}`, amountCents: 10000 },
        clientMeta,
      ),
    ).rejects.toBeInstanceOf(AuthorizationError);

    const auditRows = await databases.owner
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
      scope,
      secretaryActor,
      {
        idempotencyKey: generateUuidV7(),
        patientId,
        serviceName: "Consulta Clínica Geral",
        amountCents: 25000,
        paymentMethod: "PIX",
        notes: "Pagamento via QR Code",
      },
      clientMeta,
      paidAtMorning,
    );
    createdPaymentIds.push(pixPayment.id);

    expect(pixPayment.receiptNumber).toMatch(/^REC-20261018-[0-9A-F]{4}$/);
    expect(pixPayment.status).toBe("PAID");
    expect(pixPayment.amountCents).toBe(25000);

    const cardPayment = await createPayment(
      scope,
      secretaryActor,
      {
        idempotencyKey: generateUuidV7(),
        patientId,
        serviceName: "Ultrassonografia Abdominal Total",
        amountCents: 18050,
        paymentMethod: "CREDIT_CARD",
      },
      clientMeta,
      paidAtMidday,
    );
    createdPaymentIds.push(cardPayment.id);

    const cashPayment = await createPayment(
      scope,
      secretaryActor,
      {
        idempotencyKey: generateUuidV7(),
        patientId,
        serviceName: "Retorno Particular",
        amountCents: 10000,
        paymentMethod: "CASH",
      },
      clientMeta,
      paidAtAfternoon,
    );
    createdPaymentIds.push(cashPayment.id);

    // Verify daily totals before cancellation
    const reportBefore = await listDailyPayments(
      scope,
      secretaryActor,
      { date: testDate },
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
      scope,
      secretaryActor,
      pixPayment.id,
      clientMeta,
    );
    expect(receipt.mimeType).toBe("application/pdf");
    expect(receipt.fileName).toBe(`recibo-${pixPayment.receiptNumber}.pdf`);
    const pdfHeader = Buffer.from(receipt.bytes.slice(0, 5)).toString("ascii");
    expect(pdfHeader).toBe("%PDF-");
    expect(receipt.bytes.byteLength).toBeGreaterThan(1000);

    // Cancel cash payment & check audit log
    const cancelled = await cancelPayment(
      scope,
      secretaryActor,
      cashPayment.id,
      { reason: "Lançamento em duplicidade na recepção" },
      clientMeta,
      paidAtAfternoon,
    );
    expect(cancelled.status).toBe("CANCELLED");
    expect(cancelled.cancelledAt).not.toBeNull();
    expect(cancelled.cancellationReason).toBe("Lançamento em duplicidade na recepção");

    // Double cancellation rejected with 409
    await expect(
      cancelPayment(
        scope,
        secretaryActor,
        cashPayment.id,
        { reason: "Segunda tentativa" },
        clientMeta,
      ),
    ).rejects.toBeInstanceOf(FinanceConflictError);

    // Daily summary after cancellation excludes cancelled amount
    const reportAfter = await listDailyPayments(
      scope,
      adminActor,
      { date: testDate },
      paidAtAfternoon,
    );
    expect(reportAfter.summary.countPaid).toBe(2);
    expect(reportAfter.summary.countCancelled).toBe(1);
    expect(reportAfter.summary.totalPaidCents).toBe(43050);
    expect(reportAfter.summary.byMethod.CASH).toBe(0);

    // Verify audit logs for PAYMENT_RECORDED, PAYMENT_RECEIPT_GENERATED, PAYMENT_CANCELLED
    const paymentAuditRows = await databases.owner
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
      scope,
      secretaryActor,
      { date: testDate },
      clientMeta,
      paidAtAfternoon,
    );
    expect(exported.filename).toBe(`caixa-${testDate}.csv`);
    expect(exported.csv.startsWith("﻿")).toBe(true);
    expect(exported.csv).toContain(
      "Recibo;Data/Hora;Paciente;Serviço;Forma de Pagamento;Valor (R$);Status;Recebido por",
    );
    expect(exported.csv).toContain("R$ 250,00");
    expect(exported.csv).toContain("R$ 180,50");
    expect(exported.csv).toContain("Cartão de crédito");
    expect(exported.csv).toContain("Estornado");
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
    expect(csv.startsWith("﻿")).toBe(true);
    expect(csv).toContain("'=CMD|' /C calc'!A0");
    expect(csv).toContain('"\' +Consulta Especial; VIP"'.replace("' +", "'+"));
    expect(csv).toContain("'@Secretaria");
  });

  it("returns 403 AuthorizationError for DOCTOR-only and PSYCHOLOGIST-only actors across all finance operations", async () => {
    const paymentIdForTest = createdPaymentIds[0] ?? generateUuidV7();

    for (const restrictedActor of [doctorActor, psychologistActor]) {
      await expect(listServicePrices(scope, restrictedActor)).rejects.toBeInstanceOf(
        AuthorizationError,
      );
      await expect(
        createOrUpdateServicePrice(
          scope,
          restrictedActor,
          { name: "Bloqueado", amountCents: 10000 },
          clientMeta,
        ),
      ).rejects.toBeInstanceOf(AuthorizationError);
      await expect(
        listDailyPayments(scope, restrictedActor, { date: testDate }),
      ).rejects.toBeInstanceOf(AuthorizationError);
      await expect(
        createPayment(
          scope,
          restrictedActor,
          {
            idempotencyKey: generateUuidV7(),
            patientId,
            serviceName: "Bloqueado",
            amountCents: 10000,
            paymentMethod: "PIX",
          },
          clientMeta,
        ),
      ).rejects.toBeInstanceOf(AuthorizationError);
      await expect(
        cancelPayment(
          scope,
          restrictedActor,
          paymentIdForTest,
          { reason: "Bloqueado" },
          clientMeta,
        ),
      ).rejects.toBeInstanceOf(AuthorizationError);
      await expect(
        generatePaymentReceiptPdf(scope, restrictedActor, paymentIdForTest, clientMeta),
      ).rejects.toBeInstanceOf(AuthorizationError);
    }
  });
});
