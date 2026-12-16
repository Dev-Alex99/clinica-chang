import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auditLogs, payments } from "@/db/schema";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { fulfilledValue, inScope, raceBehindLock } from "@/test/concurrency";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { TestClinic, TestDatabases } from "@/test/test-clinic";
import { createPaymentSchema } from "./finance-schemas";
import { createPayment } from "./finance-service";
import { lockPaymentRequest, PaymentRequestConflictError } from "./payment-idempotency";

const CLIENT_META: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-payment-idempotency",
};

function secretary(userId: string): AuthActor {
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

describe("POST /api/v1/finance/payments idempotency (reliability audit 2026-12-16)", () => {
  let databases: TestDatabases;
  let clinic: TestClinic;
  let actor: AuthActor;
  let patientId: string;

  beforeAll(async () => {
    databases = openTestDatabases();
    clinic = await createTestClinic(databases);
    actor = secretary(await clinic.fixtures.user({ roles: ["SECRETARY"] }));
    patientId = await clinic.fixtures.patient();
  });

  afterAll(async () => {
    await databases.end();
  });

  function pay(idempotencyKey: string, amountCents = 15_000) {
    return createPayment(
      clinic.scope,
      actor,
      { idempotencyKey, patientId, serviceName: "Consulta", amountCents, paymentMethod: "PIX" },
      CLIENT_META,
    );
  }

  async function paymentsWithKey(idempotencyKey: string): Promise<number> {
    const rows = await databases.owner
      .select({ id: payments.id })
      .from(payments)
      .where(
        and(eq(payments.clinicId, clinic.clinicId), eq(payments.idempotencyKey, idempotencyKey)),
      );
    return rows.length;
  }

  it("answers a retry after a lost response with the payment already recorded", async () => {
    const idempotencyKey = randomUUID();
    const first = await pay(idempotencyKey);

    const retry = await pay(idempotencyKey);

    expect(retry.id).toBe(first.id);
    expect(retry.receiptNumber).toBe(first.receiptNumber);
    expect(await paymentsWithKey(idempotencyKey)).toBe(1);
    const recorded = await databases.owner
      .select({ id: auditLogs.id })
      .from(auditLogs)
      .where(and(eq(auditLogs.action, "PAYMENT_RECORDED"), eq(auditLogs.resourceId, first.id)));
    expect(recorded).toHaveLength(1);
  });

  it("records one payment when two submits with the same key race", async () => {
    const idempotencyKey = randomUUID();
    const submit = (): Promise<string> => pay(idempotencyKey).then((payment) => payment.id);

    const [a, b] = await raceBehindLock({
      observer: databases.owner,
      open: inScope(clinic.scope),
      hold: (tx) => lockPaymentRequest(tx, idempotencyKey),
      racers: [submit, submit],
    });

    expect(typeof fulfilledValue(a)).toBe("string");
    expect(fulfilledValue(b)).toBe(fulfilledValue(a));
    expect(await paymentsWithKey(idempotencyKey)).toBe(1);
  });

  it("refuses the same key with another amount (409) instead of recording or hiding it", async () => {
    const idempotencyKey = randomUUID();
    await pay(idempotencyKey, 15_000);

    await expect(pay(idempotencyKey, 20_000)).rejects.toBeInstanceOf(PaymentRequestConflictError);
    expect(await paymentsWithKey(idempotencyKey)).toBe(1);
  });

  it("records two payments for two keys", async () => {
    const first = await pay(randomUUID());
    const second = await pay(randomUUID());

    expect(second.id).not.toBe(first.id);
  });

  it("requires the key, so no screen can record a payment that a retry would duplicate", () => {
    const withoutKey = createPaymentSchema.safeParse({
      patientId,
      serviceName: "Consulta",
      amountCents: 15_000,
      paymentMethod: "PIX",
    });

    expect(withoutKey.success).toBe(false);
  });
});
