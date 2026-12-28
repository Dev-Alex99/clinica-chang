import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { lockExamOrder } from "@/db/row-locks";
import { auditLogs, examOrders } from "@/db/schema";
import { AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { apiHandler } from "@/lib/http/api-handler";
import { grantTestChartAccess } from "@/test/chart-access";
import { fulfilledValue, inScope, raceBehindLock, rejectionReason } from "@/test/concurrency";
import { doctorActor, secretaryActor } from "@/test/test-actors";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { EncounterGraph, TestClinic, TestDatabases } from "@/test/test-clinic";
import { ClinicalValidationError } from "./clinical-service";
import {
  createExamOrder,
  ExamOrderAlreadyReviewedError,
  listExamOrders,
  updateExamOrder,
  updateExamOrderSchema,
} from "./exam-orders-service";
import { recordExamResultValues } from "./exam-result-values-service";
import {
  CRITICAL_VALUES_ACKNOWLEDGMENT_MESSAGE_PT_BR,
  CRITICAL_VALUES_NOT_ACKNOWLEDGED,
} from "./lab-critical-values";

const CLIENT_META: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-exam-order-critical-ack",
};

describe("updateExamOrderSchema acknowledgeCriticalValues (unit)", () => {
  it("accepts true or omitted, and rejects false or non-boolean values", () => {
    expect(
      updateExamOrderSchema.parse({ status: "REVIEWED", acknowledgeCriticalValues: true }),
    ).toMatchObject({ status: "REVIEWED", acknowledgeCriticalValues: true });

    expect(updateExamOrderSchema.parse({ status: "REVIEWED" })).toEqual({
      status: "REVIEWED",
    });

    expect(
      updateExamOrderSchema.safeParse({ status: "REVIEWED", acknowledgeCriticalValues: false })
        .success,
    ).toBe(false);

    expect(
      updateExamOrderSchema.safeParse({ status: "REVIEWED", acknowledgeCriticalValues: "true" })
        .success,
    ).toBe(false);

    // Acknowledgment alone without any update field is rejected.
    expect(updateExamOrderSchema.safeParse({ acknowledgeCriticalValues: true }).success).toBe(
      false,
    );
  });
});

describe("critical lab value acknowledgment on exam order review (T-LAB-6)", () => {
  let databases: TestDatabases;
  let clinic: TestClinic;
  let graph: EncounterGraph;
  let doctor: AuthActor;
  let secondDoctor: AuthActor;
  let secretary: AuthActor;

  async function newOrder(examName = "Eletrólitos"): Promise<string> {
    const order = await createExamOrder(
      clinic.scope,
      doctor,
      { patientId: graph.patientId, encounterId: graph.encounterId, examName },
      CLIENT_META,
    );
    return order.id;
  }

  async function updateAuditsFor(examOrderId: string) {
    return databases.owner
      .select({
        id: auditLogs.id,
        action: auditLogs.action,
        metadata: auditLogs.metadata,
      })
      .from(auditLogs)
      .where(
        and(eq(auditLogs.resourceId, examOrderId), eq(auditLogs.action, "EXAM_ORDER_UPDATED")),
      );
  }

  async function orderStateOf(examOrderId: string) {
    const [row] = await databases.owner
      .select({
        status: examOrders.status,
        reviewedByProfessionalId: examOrders.reviewedByProfessionalId,
        reviewedAt: examOrders.reviewedAt,
      })
      .from(examOrders)
      .where(eq(examOrders.id, examOrderId))
      .limit(1);
    return row;
  }

  beforeAll(async () => {
    databases = openTestDatabases();
    clinic = await createTestClinic(databases);
    graph = await clinic.fixtures.encounterGraph();
    doctor = doctorActor(graph);
    secondDoctor = doctorActor(await clinic.fixtures.professional({ councilType: "CRM" }));
    secretary = secretaryActor(await clinic.fixtures.user({ roles: ["SECRETARY"] }));
    await grantTestChartAccess(clinic.scope, secondDoctor, graph.patientId);
  });

  afterAll(async () => {
    await databases.end();
  });

  it("refuses reviewing a critical order without acknowledgment (422, no DB or audit change) and succeeds with acknowledgment", async () => {
    const examOrderId = await newOrder("Potássio e Glicemia");
    await recordExamResultValues(
      clinic.scope,
      doctor,
      examOrderId,
      {
        collectedAt: "2026-12-28",
        values: [
          { code: "POTASSIUM", value: 6.9 },
          { code: "GLUCOSE_FASTING", value: 42 },
        ],
      },
      CLIENT_META,
    );

    // Doctor list sees hasCriticalValues = true; secretary view redacts it to false.
    const doctorList = await listExamOrders(
      clinic.scope,
      doctor,
      { patientId: graph.patientId },
      CLIENT_META,
    );
    expect(doctorList.find((o) => o.id === examOrderId)?.hasCriticalValues).toBe(true);
    const secretaryList = await listExamOrders(
      clinic.scope,
      secretary,
      { patientId: graph.patientId },
      CLIENT_META,
    );
    expect(secretaryList.find((o) => o.id === examOrderId)?.hasCriticalValues).toBe(false);

    // Secretary cannot submit acknowledgeCriticalValues.
    await expect(
      updateExamOrder(
        clinic.scope,
        secretary,
        examOrderId,
        { status: "RESULT_RECEIVED", acknowledgeCriticalValues: true },
        CLIENT_META,
      ),
    ).rejects.toBeInstanceOf(AuthorizationError);

    // Reviewing without acknowledgment fails with 422 CRITICAL_VALUES_NOT_ACKNOWLEDGED.
    let refusal: unknown;
    try {
      await updateExamOrder(clinic.scope, doctor, examOrderId, { status: "REVIEWED" }, CLIENT_META);
    } catch (error: unknown) {
      refusal = error;
    }
    expect(refusal).toBeInstanceOf(ClinicalValidationError);
    expect(refusal).toMatchObject({
      statusCode: 422,
      code: CRITICAL_VALUES_NOT_ACKNOWLEDGED,
      userMessagePtBr: CRITICAL_VALUES_ACKNOWLEDGMENT_MESSAGE_PT_BR,
    });

    // HTTP error boundary maps the refusal to 422 with the exact code and pt-BR message.
    const httpHandler = apiHandler("PATCH /api/v1/exam-orders/[id]", async () => {
      await updateExamOrder(clinic.scope, doctor, examOrderId, { status: "REVIEWED" }, CLIENT_META);
      return new Response(null, { status: 200 });
    });
    const httpResponse = await httpHandler();
    expect(httpResponse.status).toBe(422);
    expect(await httpResponse.json()).toEqual({
      error: {
        code: CRITICAL_VALUES_NOT_ACKNOWLEDGED,
        message: CRITICAL_VALUES_ACKNOWLEDGMENT_MESSAGE_PT_BR,
      },
    });

    // Neither the order row nor audit_logs were modified on refusal.
    expect(await orderStateOf(examOrderId)).toEqual({
      status: "RESULT_RECEIVED",
      reviewedByProfessionalId: null,
      reviewedAt: null,
    });
    expect(await updateAuditsFor(examOrderId)).toHaveLength(0);

    // With acknowledgeCriticalValues: true, review succeeds and audits analyte codes only (zero PHI).
    const reviewed = await updateExamOrder(
      clinic.scope,
      doctor,
      examOrderId,
      { status: "REVIEWED", acknowledgeCriticalValues: true },
      CLIENT_META,
    );
    expect(reviewed.status).toBe("REVIEWED");
    expect(reviewed.reviewedByProfessionalId).toBe(doctor.professionalId);
    expect(reviewed.reviewedAt).toBeInstanceOf(Date);
    expect(reviewed.hasCriticalValues).toBe(true);

    const audits = await updateAuditsFor(examOrderId);
    expect(audits).toHaveLength(1);
    expect(audits[0]?.metadata).toMatchObject({
      previousStatus: "RESULT_RECEIVED",
      status: "REVIEWED",
      criticalValuesAcknowledged: true,
      criticalAnalyteCodes: ["GLUCOSE_FASTING", "POTASSIUM"],
    });
    // Zero PHI/values in audit metadata.
    const serialized = JSON.stringify(audits[0]?.metadata);
    expect(serialized).not.toContain("6.9");
    expect(serialized).not.toContain("42");
  });

  it("reviews an order without critical values normally, with or without acknowledgeCriticalValues", async () => {
    const orderWithoutFlag = await newOrder("Ureia");
    await recordExamResultValues(
      clinic.scope,
      doctor,
      orderWithoutFlag,
      { collectedAt: "2026-12-28", values: [{ code: "UREA", value: 60 }] },
      CLIENT_META,
    );
    const reviewedWithoutFlag = await updateExamOrder(
      clinic.scope,
      doctor,
      orderWithoutFlag,
      { status: "REVIEWED" },
      CLIENT_META,
    );
    expect(reviewedWithoutFlag.status).toBe("REVIEWED");
    expect(reviewedWithoutFlag.hasCriticalValues).toBe(false);
    const auditsWithoutFlag = await updateAuditsFor(orderWithoutFlag);
    expect(auditsWithoutFlag).toHaveLength(1);
    expect(auditsWithoutFlag[0]?.metadata).not.toHaveProperty("criticalValuesAcknowledged");

    const orderWithFlag = await newOrder("Creatinina");
    await recordExamResultValues(
      clinic.scope,
      doctor,
      orderWithFlag,
      { collectedAt: "2026-12-28", values: [{ code: "CREATININE", value: 1.1 }] },
      CLIENT_META,
    );
    const reviewedWithFlag = await updateExamOrder(
      clinic.scope,
      doctor,
      orderWithFlag,
      { status: "REVIEWED", acknowledgeCriticalValues: true },
      CLIENT_META,
    );
    expect(reviewedWithFlag.status).toBe("REVIEWED");
    const auditsWithFlag = await updateAuditsFor(orderWithFlag);
    expect(auditsWithFlag).toHaveLength(1);
    expect(auditsWithFlag[0]?.metadata).not.toHaveProperty("criticalValuesAcknowledged");
  });

  it("does not require acknowledgment once a critical value is corrected to normal or retracted", async () => {
    const correctedOrder = await newOrder("Potássio Corrigido");
    await recordExamResultValues(
      clinic.scope,
      doctor,
      correctedOrder,
      { collectedAt: "2026-12-28", values: [{ code: "POTASSIUM", value: 6.8 }] },
      CLIENT_META,
    );
    await recordExamResultValues(
      clinic.scope,
      doctor,
      correctedOrder,
      { collectedAt: "2026-12-28", values: [{ code: "POTASSIUM", value: 4.2 }] },
      CLIENT_META,
    );
    const reviewedCorrected = await updateExamOrder(
      clinic.scope,
      doctor,
      correctedOrder,
      { status: "REVIEWED" },
      CLIENT_META,
    );
    expect(reviewedCorrected.status).toBe("REVIEWED");

    const retractedOrder = await newOrder("Sódio Retratado");
    await recordExamResultValues(
      clinic.scope,
      doctor,
      retractedOrder,
      { collectedAt: "2026-12-28", values: [{ code: "SODIUM", value: 115 }] },
      CLIENT_META,
    );
    await recordExamResultValues(
      clinic.scope,
      doctor,
      retractedOrder,
      { collectedAt: "2026-12-28", values: [{ code: "SODIUM", value: null }] },
      CLIENT_META,
    );
    const reviewedRetracted = await updateExamOrder(
      clinic.scope,
      doctor,
      retractedOrder,
      { status: "REVIEWED" },
      CLIENT_META,
    );
    expect(reviewedRetracted.status).toBe("REVIEWED");
  });

  it("concurrency: critical value written ahead of an unacknowledged review rejects the review with 422", async () => {
    const examOrderId = await newOrder("Potássio Corrida A");
    await recordExamResultValues(
      clinic.scope,
      doctor,
      examOrderId,
      { collectedAt: "2026-12-28", values: [{ code: "POTASSIUM", value: 4.3 }] },
      CLIENT_META,
    );

    const [recorded, reviewed] = await raceBehindLock({
      observer: databases.owner,
      open: inScope(clinic.scope),
      hold: async (tx) => {
        await lockExamOrder(tx, examOrderId);
      },
      racers: [
        () =>
          recordExamResultValues(
            clinic.scope,
            doctor,
            examOrderId,
            { collectedAt: "2026-12-28", values: [{ code: "POTASSIUM", value: 6.5 }] },
            CLIENT_META,
          ),
        () =>
          updateExamOrder(clinic.scope, doctor, examOrderId, { status: "REVIEWED" }, CLIENT_META),
      ],
    });

    expect(fulfilledValue(recorded)).toMatchObject({ hasCriticalValues: true });
    expect(rejectionReason(reviewed)).toMatchObject({
      statusCode: 422,
      code: CRITICAL_VALUES_NOT_ACKNOWLEDGED,
    });
    expect(await orderStateOf(examOrderId)).toEqual({
      status: "RESULT_RECEIVED",
      reviewedByProfessionalId: null,
      reviewedAt: null,
    });
  });

  it("concurrency: unacknowledged review ahead of a critical value is reopened so it never stays REVIEWED", async () => {
    const examOrderId = await newOrder("Potássio Corrida B");
    await recordExamResultValues(
      clinic.scope,
      doctor,
      examOrderId,
      { collectedAt: "2026-12-28", values: [{ code: "POTASSIUM", value: 4.3 }] },
      CLIENT_META,
    );

    const [reviewed, recorded] = await raceBehindLock({
      observer: databases.owner,
      open: inScope(clinic.scope),
      hold: async (tx) => {
        await lockExamOrder(tx, examOrderId);
      },
      racers: [
        () =>
          updateExamOrder(clinic.scope, doctor, examOrderId, { status: "REVIEWED" }, CLIENT_META),
        () =>
          recordExamResultValues(
            clinic.scope,
            doctor,
            examOrderId,
            { collectedAt: "2026-12-28", values: [{ code: "POTASSIUM", value: 6.5 }] },
            CLIENT_META,
          ),
      ],
    });

    expect(fulfilledValue(reviewed)).toMatchObject({ status: "REVIEWED" });
    expect(fulfilledValue(recorded)).toMatchObject({
      hasCriticalValues: true,
      examOrder: { status: "RESULT_RECEIVED" },
    });
    expect(await orderStateOf(examOrderId)).toEqual({
      status: "RESULT_RECEIVED",
      reviewedByProfessionalId: null,
      reviewedAt: null,
    });
  });

  it("concurrency: two simultaneous reviews let one win and reject the second with 409 (never 500)", async () => {
    const examOrderId = await newOrder("Potássio Revisão Simultânea");
    await recordExamResultValues(
      clinic.scope,
      doctor,
      examOrderId,
      { collectedAt: "2026-12-28", values: [{ code: "POTASSIUM", value: 6.4 }] },
      CLIENT_META,
    );

    const [first, second] = await raceBehindLock({
      observer: databases.owner,
      open: inScope(clinic.scope),
      hold: async (tx) => {
        await lockExamOrder(tx, examOrderId);
      },
      racers: [
        () =>
          updateExamOrder(
            clinic.scope,
            doctor,
            examOrderId,
            { status: "REVIEWED", acknowledgeCriticalValues: true },
            CLIENT_META,
          ),
        () =>
          updateExamOrder(
            clinic.scope,
            secondDoctor,
            examOrderId,
            { status: "REVIEWED", acknowledgeCriticalValues: true },
            CLIENT_META,
          ),
      ],
    });

    expect(fulfilledValue(first)).toMatchObject({
      status: "REVIEWED",
      reviewedByProfessionalId: doctor.professionalId,
    });
    const loser = rejectionReason(second);
    expect(loser).toBeInstanceOf(ExamOrderAlreadyReviewedError);
    expect(loser).toMatchObject({
      statusCode: 409,
      code: "EXAM_ORDER_ALREADY_REVIEWED",
    });

    expect(await orderStateOf(examOrderId)).toMatchObject({
      status: "REVIEWED",
      reviewedByProfessionalId: doctor.professionalId,
    });
    expect(await updateAuditsFor(examOrderId)).toHaveLength(1);
  });
});
