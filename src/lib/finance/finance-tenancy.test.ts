import { eq } from "drizzle-orm";
import { generateUuidV7 } from "@/db/uuid";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { extractPgErrorCode } from "@/db/pg-error";
import { payments } from "@/db/schema";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { TestClinic, TestDatabases } from "@/test/test-clinic";
import {
  cancelPayment,
  createOrUpdateServicePrice,
  createPayment,
  exportDailyCashflowCsv,
  generatePaymentReceiptPdf,
  listDailyPayments,
  listServicePrices,
} from "./finance-service";
import { FinanceNotFoundError } from "./finance-schemas";

const CLIENT_META: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-finance-tenancy",
};

const PAID_AT = new Date("2026-11-03T10:00:00.000-03:00");

function secretaryActor(userId: string): AuthActor {
  return {
    userId,
    roles: ["SECRETARY"],
    activeRole: "SECRETARY",
    isActive: true,
    professionalId: null,
    councilType: null,
    councilNumber: null,
  };
}

function adminActor(userId: string): AuthActor {
  return { ...secretaryActor(userId), roles: ["ADMIN"], activeRole: "ADMIN" };
}

interface CashierSite {
  readonly clinic: TestClinic;
  readonly secretary: AuthActor;
  readonly patientId: string;
}

async function cashierSite(databases: TestDatabases): Promise<CashierSite> {
  const clinic = await createTestClinic(databases);
  const secretary = secretaryActor(await clinic.fixtures.user({ roles: ["SECRETARY"] }));
  return { clinic, secretary, patientId: await clinic.fixtures.patient() };
}

describe("private cashier (caixa particular) of two clinics", () => {
  let databases: TestDatabases;
  let siteA: CashierSite;
  let siteB: CashierSite;

  beforeAll(async () => {
    databases = openTestDatabases();
    siteA = await cashierSite(databases);
    siteB = await cashierSite(databases);
  });

  afterAll(async () => {
    await databases.end();
  });

  async function payIn(
    site: CashierSite,
    amountCents = 15000,
  ): Promise<{ id: string; receiptNumber: string }> {
    const payment = await createPayment(
      site.clinic.scope,
      site.secretary,
      {
        idempotencyKey: generateUuidV7(),
        patientId: site.patientId,
        serviceName: "Consulta Particular",
        amountCents,
        paymentMethod: "PIX",
      },
      CLIENT_META,
      PAID_AT,
    );
    return { id: payment.id, receiptNumber: payment.receiptNumber };
  }

  async function insertWithReceiptNumber(site: CashierSite, receiptNumber: string): Promise<void> {
    await site.clinic.scope.run((tx) =>
      tx.insert(payments).values({
        receiptNumber,
        patientId: site.patientId,
        serviceName: "Consulta Particular",
        amountCents: 15000,
        paymentMethod: "PIX",
        receivedByUserId: site.secretary.userId,
        paidAt: PAID_AT,
      }),
    );
  }

  it("lets two clinics issue the same receipt number on the same day, but never twice in one clinic", async () => {
    const issuedInA = await payIn(siteA);
    expect(issuedInA.receiptNumber).toMatch(/^REC-20261103-[0-9A-F]{4}$/);

    await expect(insertWithReceiptNumber(siteB, issuedInA.receiptNumber)).resolves.toBeUndefined();

    const duplicateInA = await insertWithReceiptNumber(siteA, issuedInA.receiptNumber).then(
      () => null,
      (error: unknown) => extractPgErrorCode(error),
    );
    expect(duplicateInA).toBe("23505");

    const sameNumberRows = await databases.owner
      .select({ clinicId: payments.clinicId })
      .from(payments)
      .where(eq(payments.receiptNumber, issuedInA.receiptNumber));
    expect(sameNumberRows.map((row) => row.clinicId).sort()).toEqual(
      [siteA.clinic.clinicId, siteB.clinic.clinicId].sort(),
    );
  });

  it("counts and exports only the active clinic's payments in the daily cashier", async () => {
    const paymentA = await payIn(siteA, 31000);
    const paymentB = await payIn(siteB, 12000);

    const reportB = await listDailyPayments(siteB.clinic.scope, siteB.secretary, {
      date: "2026-11-03",
    });
    const idsInB = reportB.payments.map((payment) => payment.id);
    expect(idsInB).toContain(paymentB.id);
    expect(idsInB).not.toContain(paymentA.id);
    expect(reportB.payments.every((payment) => payment.patientId === siteB.patientId)).toBe(true);

    const exportedB = await exportDailyCashflowCsv(
      siteB.clinic.scope,
      siteB.secretary,
      { date: "2026-11-03" },
      CLIENT_META,
    );
    expect(exportedB.csv).toContain(paymentB.receiptNumber);
    expect(exportedB.csv).not.toContain("R$ 310,00");
  });

  it("answers not found for another clinic's payment, patient or price and changes nothing", async () => {
    const paymentA = await payIn(siteA);
    const scopeB = siteB.clinic.scope;

    await expect(
      cancelPayment(scopeB, siteB.secretary, paymentA.id, { reason: "Outra clínica" }, CLIENT_META),
    ).rejects.toBeInstanceOf(FinanceNotFoundError);
    await expect(
      generatePaymentReceiptPdf(scopeB, siteB.secretary, paymentA.id, CLIENT_META),
    ).rejects.toBeInstanceOf(FinanceNotFoundError);
    await expect(
      createPayment(
        scopeB,
        siteB.secretary,
        {
          idempotencyKey: generateUuidV7(),
          patientId: siteA.patientId,
          serviceName: "Consulta",
          amountCents: 1000,
          paymentMethod: "CASH",
        },
        CLIENT_META,
        PAID_AT,
      ),
    ).rejects.toBeInstanceOf(FinanceNotFoundError);

    const reportA = await listDailyPayments(siteA.clinic.scope, siteA.secretary, {
      date: "2026-11-03",
    });
    expect(reportA.payments.find((payment) => payment.id === paymentA.id)?.status).toBe("PAID");

    const adminA = adminActor(await siteA.clinic.fixtures.user({ roles: ["ADMIN"] }));
    const adminB = adminActor(await siteB.clinic.fixtures.user({ roles: ["ADMIN"] }));
    // Unique per run while `service_prices.name` is still globally unique (dropped by its own batch).
    const priceName = `Consulta Particular ${siteA.clinic.clinicId}`;
    const priceA = await createOrUpdateServicePrice(
      siteA.clinic.scope,
      adminA,
      { name: priceName, amountCents: 25000 },
      CLIENT_META,
    );
    expect((await listServicePrices(scopeB, adminB)).map((price) => price.id)).not.toContain(
      priceA.id,
    );
    await expect(
      createOrUpdateServicePrice(
        scopeB,
        adminB,
        { id: priceA.id, name: priceName, amountCents: 1 },
        CLIENT_META,
      ),
    ).rejects.toBeInstanceOf(FinanceNotFoundError);
    const pricesA = await listServicePrices(siteA.clinic.scope, adminA);
    expect(pricesA.find((price) => price.id === priceA.id)?.amountCents).toBe(25000);
  });
});
