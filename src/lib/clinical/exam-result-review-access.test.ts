import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auditLogs, chartAccessGrants, examOrders } from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { doctorActor, psychologistActor, secretaryActor } from "@/test/test-actors";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type {
  EncounterGraph,
  ProfessionalFixture,
  TestClinic,
  TestDatabases,
} from "@/test/test-clinic";
import { getChartAccessStatus } from "./chart-access-service";
import { openExamResultForReview } from "./exam-result-review-access";

const META: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-exam-result-review",
};

describe("openExamResultForReview (spec 03, ticket 10)", () => {
  let databases: TestDatabases;
  let clinic: TestClinic;
  let graph: EncounterGraph;
  let doctor: AuthActor;
  let otherDoctor: ProfessionalFixture;

  /** A patient with no encounter today and an exam order of `requestedBy` in `status`. */
  async function resultOf(
    requestedBy: string,
    status: "PENDING" | "RESULT_RECEIVED" | "REVIEWED" = "RESULT_RECEIVED",
    reviewedAt: Date | null = null,
  ): Promise<{ patientId: string; examOrderId: string }> {
    const patientId = await clinic.fixtures.patient();
    const examOrderId = generateUuidV7();
    await clinic.scope.run((tx) =>
      tx.insert(examOrders).values({
        id: examOrderId,
        patientId,
        requestedByProfessionalId: requestedBy,
        examName: "Hemograma completo",
        status,
        resultDate: status === "PENDING" ? null : "2026-12-09",
        ...(status === "REVIEWED" ? { reviewedByProfessionalId: requestedBy, reviewedAt } : {}),
      }),
    );
    return { patientId, examOrderId };
  }

  beforeAll(async () => {
    databases = openTestDatabases();
    clinic = await createTestClinic(databases);
    graph = await clinic.fixtures.encounterGraph();
    doctor = doctorActor(graph);
    otherDoctor = await clinic.fixtures.professional();
  });

  afterAll(async () => {
    await databases.end();
  });

  it("opens the chart of the doctor's own result with an EXAM_RESULT_REVIEW access, without asking", async () => {
    const { patientId, examOrderId } = await resultOf(graph.professionalId);
    expect(await getChartAccessStatus(clinic.scope, doctor, patientId)).toEqual({ basis: "NONE" });

    const opened = await openExamResultForReview(clinic.scope, doctor, examOrderId, META);

    expect(opened).toMatchObject({ patientId, basis: "GRANT" });
    expect(await getChartAccessStatus(clinic.scope, doctor, patientId)).toMatchObject({
      basis: "GRANT",
    });
    const grants = await clinic.scope.run((tx) =>
      tx.select().from(chartAccessGrants).where(eq(chartAccessGrants.patientId, patientId)),
    );
    expect(grants).toHaveLength(1);
    expect(grants[0]).toMatchObject({
      userId: doctor.userId,
      reasonCode: "EXAM_RESULT_REVIEW",
      reasonNote: null,
    });
    const audits = await clinic.scope.run((tx) =>
      tx
        .select({ metadata: auditLogs.metadata })
        .from(auditLogs)
        .where(
          and(eq(auditLogs.patientId, patientId), eq(auditLogs.action, "CHART_ACCESS_GRANTED")),
        ),
    );
    expect(audits).toEqual([{ metadata: { reasonCode: "EXAM_RESULT_REVIEW", examOrderId } }]);
  });

  it("adds no second access when the doctor opens the same result again", async () => {
    const { patientId, examOrderId } = await resultOf(graph.professionalId);

    await openExamResultForReview(clinic.scope, doctor, examOrderId, META);
    await openExamResultForReview(clinic.scope, doctor, examOrderId, META);

    const grants = await clinic.scope.run((tx) =>
      tx
        .select({ id: chartAccessGrants.id })
        .from(chartAccessGrants)
        .where(eq(chartAccessGrants.patientId, patientId)),
    );
    expect(grants).toHaveLength(1);
  });

  it("grants nothing for another doctor's order or an order without a result: the chart still asks for a reason", async () => {
    const foreign = await resultOf(otherDoctor.professionalId);
    const pending = await resultOf(graph.professionalId, "PENDING");

    for (const { examOrderId, patientId } of [foreign, pending]) {
      await expect(
        openExamResultForReview(clinic.scope, doctor, examOrderId, META),
      ).rejects.toMatchObject({
        statusCode: 403,
        code: "CHART_ACCESS_REASON_REQUIRED",
      });
      expect(await getChartAccessStatus(clinic.scope, doctor, patientId)).toEqual({
        basis: "NONE",
      });
    }
  });

  it("grants nothing for an order the doctor reviewed on an earlier day (review N7)", async () => {
    const yesterday = new Date(Date.now() - 36 * 60 * 60 * 1000);
    const { patientId, examOrderId } = await resultOf(graph.professionalId, "REVIEWED", yesterday);

    await expect(
      openExamResultForReview(clinic.scope, doctor, examOrderId, META),
    ).rejects.toMatchObject({
      statusCode: 403,
      code: "CHART_ACCESS_REASON_REQUIRED",
    });
    expect(await getChartAccessStatus(clinic.scope, doctor, patientId)).toEqual({ basis: "NONE" });
  });

  it('still opens an order the doctor reviewed today, as after "Marcar como revisado"', async () => {
    const { patientId, examOrderId } = await resultOf(graph.professionalId, "REVIEWED", new Date());

    expect(await openExamResultForReview(clinic.scope, doctor, examOrderId, META)).toMatchObject({
      patientId,
      basis: "GRANT",
    });
  });

  it("refuses reception and psychologists with 403, and an unknown order with 404", async () => {
    const { examOrderId } = await resultOf(graph.professionalId);
    const psychologist = await clinic.fixtures.professional({ councilType: "CRP" });

    await expect(
      openExamResultForReview(
        clinic.scope,
        secretaryActor(await clinic.fixtures.user()),
        examOrderId,
        META,
      ),
    ).rejects.toMatchObject({ statusCode: 403 });
    await expect(
      openExamResultForReview(clinic.scope, psychologistActor(psychologist), examOrderId, META),
    ).rejects.toMatchObject({ statusCode: 403 });
    await expect(
      openExamResultForReview(clinic.scope, doctor, generateUuidV7(), META),
    ).rejects.toMatchObject({
      statusCode: 404,
      code: "EXAM_ORDER_NOT_FOUND",
    });
  });
});
