import { randomBytes } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { lockExamOrder, lockPatient } from "@/db/row-locks";
import { auditLogs, examOrders, observationCodes, observations } from "@/db/schema";
import { AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { getProfessionalInbox } from "@/lib/home/professional-inbox-service";
import { fulfilledValue, inScope, raceBehindLock, rejectionReason } from "@/test/concurrency";
import { doctorActor, secretaryActor } from "@/test/test-actors";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { EncounterGraph, TestClinic, TestDatabases } from "@/test/test-clinic";
import { ClinicalValidationError } from "./clinical-service";
import { createExamOrder, ExamOrderNotFoundError, updateExamOrder } from "./exam-orders-service";
import {
  ExamOrderCancelledError,
  getExamResultEntry,
  getExternalExamResultTemplate,
  recordExamResultValues,
  recordExternalExamResult,
} from "./exam-result-values-service";
import { listObservationSeries } from "./observation-series-service";
import { getPatientSummary } from "./patient-summary-service";

const CLIENT_META: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-exam-result-values",
};

async function rejection(attempt: Promise<unknown>): Promise<unknown> {
  return attempt.then(
    () => undefined,
    (error: unknown) => error,
  );
}

/** A small hemograma: low hemoglobin for a woman, normal leukocytes, high platelets. */
const HEMOGRAMA = {
  collectedAt: "2026-12-08",
  values: [
    { code: "HEMOGLOBIN", value: 10.2 },
    { code: "LEUKOCYTES", value: 6.8 },
    { code: "PLATELETS", value: 520 },
  ],
};

describe("lab result values per analyte (spec 04, D4; ticket 08)", () => {
  let databases: TestDatabases;
  let clinic: TestClinic;
  let otherClinic: TestClinic;
  let graph: EncounterGraph;
  let doctor: AuthActor;
  let otherDoctor: AuthActor;
  let secretary: AuthActor;

  async function newOrder(examName = "Hemograma Completo"): Promise<string> {
    const order = await createExamOrder(
      clinic.scope,
      doctor,
      { patientId: graph.patientId, encounterId: graph.encounterId, examName },
      CLIENT_META,
    );
    return order.id;
  }

  async function rowsOf(examOrderId: string) {
    return clinic.scope.run((tx) =>
      tx
        .select({
          id: observations.id,
          code: observations.code,
          value: observations.value,
          supersedesId: observations.supersedesId,
        })
        .from(observations)
        .where(eq(observations.examOrderId, examOrderId)),
    );
  }

  async function auditActionsOf(examOrderId: string): Promise<string[]> {
    const rows = await databases.owner
      .select({
        action: auditLogs.action,
        resourceId: auditLogs.resourceId,
        metadata: auditLogs.metadata,
      })
      .from(auditLogs)
      .where(and(eq(auditLogs.patientId, graph.patientId)));
    return rows
      .filter(
        (row) =>
          row.resourceId === examOrderId || JSON.stringify(row.metadata).includes(examOrderId),
      )
      .map((row) => row.action);
  }

  beforeAll(async () => {
    databases = openTestDatabases();
    clinic = await createTestClinic(databases);
    otherClinic = await createTestClinic(databases);
    graph = await clinic.fixtures.encounterGraph();
    doctor = doctorActor(graph);
    otherDoctor = doctorActor(await otherClinic.fixtures.encounterGraph());
    secretary = secretaryActor(await clinic.fixtures.user({ roles: ["SECRETARY"] }));
  });

  afterAll(async () => {
    await databases.end();
  });

  it("offers the order's panel with the patient's default ranges", async () => {
    const examOrderId = await newOrder();
    const entry = await getExamResultEntry(clinic.scope, doctor, examOrderId, CLIENT_META);

    expect(entry.panel).toEqual({ code: "CBC", displayPt: "Hemograma completo" });
    expect(entry.panelCodes.slice(0, 3)).toEqual(["HEMOGLOBIN", "HEMATOCRIT", "ERYTHROCYTES"]);
    const hemoglobin = entry.analytes.find((analyte) => analyte.code === "HEMOGLOBIN");
    // The fixture patient is an adult woman.
    expect(hemoglobin).toMatchObject({
      unit: "g/dL",
      defaultRange: { low: 12, high: 15.5 },
      current: null,
    });
    expect(await auditActionsOf(examOrderId)).toContain("OBSERVATIONS_VIEWED");
  });

  it("records the values with their range and interpretation, receives the order, and feeds Evolução", async () => {
    const examOrderId = await newOrder();
    const entry = await recordExamResultValues(
      clinic.scope,
      doctor,
      examOrderId,
      HEMOGRAMA,
      CLIENT_META,
    );

    expect(entry.examOrder).toMatchObject({ status: "RESULT_RECEIVED", resultDate: "2026-12-08" });
    expect(entry.hasAbnormalValues).toBe(true);
    const current = Object.fromEntries(
      entry.analytes
        .filter((analyte) => analyte.current !== null)
        .map((analyte) => [analyte.code, analyte.current?.interpretation]),
    );
    expect(current).toEqual({ HEMOGLOBIN: "LOW", LEUKOCYTES: "NORMAL", PLATELETS: "HIGH" });
    expect(await auditActionsOf(examOrderId)).toContain("EXAM_RESULT_VALUES_RECORDED");

    const { series } = await listObservationSeries(
      clinic.scope,
      doctor,
      graph.patientId,
      { category: "LAB" },
      CLIENT_META,
    );
    const hemoglobin = series.find((entry) => entry.code === "HEMOGLOBIN");
    expect(hemoglobin?.points.at(-1)).toMatchObject({
      value: 10.2,
      source: "EXAM_RESULT",
      referenceLow: 12,
      referenceHigh: 15.5,
      examOrderId,
    });
  });

  it("keeps the lab's range the doctor typed, and the doctor's own interpretation", async () => {
    const examOrderId = await newOrder("TSH (Hormônio Tireoestimulante)");
    const entry = await recordExamResultValues(
      clinic.scope,
      doctor,
      examOrderId,
      {
        collectedAt: "2026-12-08",
        values: [{ code: "TSH", value: 4.3, referenceLow: 0.27, referenceHigh: 4.2 }],
      },
      CLIENT_META,
    );
    expect(entry.analytes.find((analyte) => analyte.code === "TSH")?.current).toMatchObject({
      referenceLow: 0.27,
      referenceHigh: 4.2,
      interpretation: "HIGH",
    });

    const overridden = await recordExamResultValues(
      clinic.scope,
      doctor,
      examOrderId,
      {
        collectedAt: "2026-12-08",
        values: [
          {
            code: "TSH",
            value: 4.3,
            referenceLow: 0.27,
            referenceHigh: 4.2,
            interpretation: "NORMAL",
          },
        ],
      },
      CLIENT_META,
    );
    expect(overridden.hasAbnormalValues).toBe(false);
  });

  it("does not mix a partial lab range with the catalogue default", async () => {
    const examOrderId = await newOrder("TSH (Hormônio Tireoestimulante)");
    const entry = await recordExamResultValues(
      clinic.scope,
      doctor,
      examOrderId,
      { collectedAt: "2026-12-08", values: [{ code: "TSH", value: 5, referenceLow: 0.5 }] },
      CLIENT_META,
    );
    expect(entry.analytes.find((analyte) => analyte.code === "TSH")?.current).toMatchObject({
      referenceLow: 0.5,
      referenceHigh: null,
      referenceText: null,
      interpretation: "NORMAL",
    });
  });

  it("writes nothing for an identical resubmission, and supersedes a corrected value (audited)", async () => {
    const examOrderId = await newOrder();
    await recordExamResultValues(clinic.scope, doctor, examOrderId, HEMOGRAMA, CLIENT_META);
    await recordExamResultValues(clinic.scope, doctor, examOrderId, HEMOGRAMA, CLIENT_META);
    expect(await rowsOf(examOrderId)).toHaveLength(3);

    const corrected = await recordExamResultValues(
      clinic.scope,
      doctor,
      examOrderId,
      { collectedAt: "2026-12-08", values: [{ code: "HEMOGLOBIN", value: 12.4 }] },
      CLIENT_META,
    );
    const rows = await rowsOf(examOrderId);
    expect(rows).toHaveLength(4);
    expect(rows.filter((row) => row.supersedesId !== null)).toHaveLength(1);
    expect(
      corrected.analytes.find((analyte) => analyte.code === "HEMOGLOBIN")?.current,
    ).toMatchObject({ value: 12.4, interpretation: "NORMAL" });
    expect(await auditActionsOf(examOrderId)).toContain("OBSERVATION_CORRECTED");
    const correctionAudits = await databases.owner
      .select({ metadata: auditLogs.metadata })
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.patientId, graph.patientId),
          eq(auditLogs.action, "OBSERVATION_CORRECTED"),
        ),
      );
    expect(correctionAudits.map((row) => row.metadata)).toContainEqual(
      expect.objectContaining({ examOrderId, accessBasis: expect.any(String) }),
    );

    const { series } = await listObservationSeries(
      clinic.scope,
      doctor,
      graph.patientId,
      { codes: ["HEMOGLOBIN"] },
      CLIENT_META,
    );
    const points = series[0]?.points.filter((point) => point.examOrderId === examOrderId) ?? [];
    expect(points.map((point) => point.value)).toEqual([12.4]);
  });

  it("corrects and retracts the values of an analyte deactivated after they were recorded, refusing a new one (review I5)", async () => {
    const suffix = randomBytes(4).toString("hex").toUpperCase();
    const [retired, other] = [`TEST_RETIRED_${suffix}`, `TEST_RETIRED_OTHER_${suffix}`];
    await databases.owner.insert(observationCodes).values(
      [retired, other].map((code) => ({
        code,
        displayPt: "Analito retirado",
        category: "LAB" as const,
        valueType: "QUANTITY" as const,
        ucum: "mmol/L",
      })),
    );
    const examOrderId = await newOrder("Eletrólitos");
    const submit = (values: readonly { code: string; value: number | null }[]) =>
      recordExamResultValues(
        clinic.scope,
        doctor,
        examOrderId,
        { collectedAt: "2026-12-08", values: [...values] },
        CLIENT_META,
      );
    await submit([
      { code: retired, value: 9.1 },
      { code: other, value: 4.4 },
    ]);
    await databases.owner
      .update(observationCodes)
      .set({ isActive: false })
      .where(inArray(observationCodes.code, [retired, other]));

    const entry = await submit([
      { code: retired, value: 4.1 },
      { code: other, value: null },
    ]);
    expect(entry.analytes.find((analyte) => analyte.code === retired)?.current).toMatchObject({
      value: 4.1,
    });
    const rows = await rowsOf(examOrderId);
    const corrections = rows.filter((row) => row.supersedesId !== null);
    expect(new Map(corrections.map((row) => [row.code, row.value]))).toEqual(
      new Map([
        [retired, 4.1],
        [other, null],
      ]),
    );
    // Each correction carries the chart-access basis, as its sibling events do (review N16).
    const audits = await databases.owner
      .select({ resourceId: auditLogs.resourceId, metadata: auditLogs.metadata })
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.action, "OBSERVATION_CORRECTED"),
          eq(auditLogs.patientId, graph.patientId),
        ),
      );
    const correctionAudits = audits.filter((audit) =>
      corrections.some((row) => row.id === audit.resourceId),
    );
    expect(correctionAudits).toHaveLength(2);
    for (const audit of correctionAudits) {
      expect(audit.metadata).toMatchObject({ accessBasis: expect.any(String) });
    }

    const secondOrder = await newOrder("Eletrólitos");
    expect(
      await rejection(
        recordExamResultValues(
          clinic.scope,
          doctor,
          secondOrder,
          { collectedAt: "2026-12-08", values: [{ code: retired, value: 4.1 }] },
          CLIENT_META,
        ),
      ),
    ).toBeInstanceOf(ClinicalValidationError);
  });

  it("refuses a value outside the plausible range or of an unknown analyte (422)", async () => {
    const examOrderId = await newOrder();
    expect(
      await rejection(
        recordExamResultValues(
          clinic.scope,
          doctor,
          examOrderId,
          { collectedAt: "2026-12-08", values: [{ code: "HEMOGLOBIN", value: 102 }] },
          CLIENT_META,
        ),
      ),
    ).toBeInstanceOf(ClinicalValidationError);
    expect(
      await rejection(
        recordExamResultValues(
          clinic.scope,
          doctor,
          examOrderId,
          { collectedAt: "2026-12-08", values: [{ code: "NOT_A_CODE", value: 1 }] },
          CLIENT_META,
        ),
      ),
    ).toBeInstanceOf(ClinicalValidationError);
    expect(await rowsOf(examOrderId)).toHaveLength(0);
  });

  it("answers 409 for a cancelled order, 404 for another clinic's and 403 to reception", async () => {
    const examOrderId = await newOrder();
    await updateExamOrder(clinic.scope, doctor, examOrderId, { status: "CANCELLED" }, CLIENT_META);
    expect(
      await rejection(
        recordExamResultValues(clinic.scope, doctor, examOrderId, HEMOGRAMA, CLIENT_META),
      ),
    ).toBeInstanceOf(ExamOrderCancelledError);

    const open = await newOrder();
    expect(
      await rejection(
        recordExamResultValues(otherClinic.scope, otherDoctor, open, HEMOGRAMA, CLIENT_META),
      ),
    ).toBeInstanceOf(ExamOrderNotFoundError);
    expect(
      await rejection(
        recordExamResultValues(clinic.scope, secretary, open, HEMOGRAMA, CLIENT_META),
      ),
    ).toBeInstanceOf(AuthorizationError);
    expect(
      await rejection(getExamResultEntry(clinic.scope, secretary, open, CLIENT_META)),
    ).toBeInstanceOf(AuthorizationError);
    expect(await rowsOf(open)).toHaveLength(0);
  });

  it("does not duplicate rows when the same panel is submitted twice at once", async () => {
    const examOrderId = await newOrder();
    const submit = () =>
      recordExamResultValues(clinic.scope, doctor, examOrderId, HEMOGRAMA, CLIENT_META);
    const [first, second] = await raceBehindLock({
      observer: databases.owner,
      open: inScope(clinic.scope),
      hold: async (tx) => {
        await lockExamOrder(tx, examOrderId);
      },
      racers: [submit, submit],
    });

    expect(fulfilledValue(first)).toMatchObject({ hasAbnormalValues: true });
    expect(fulfilledValue(second)).toMatchObject({ hasAbnormalValues: true });
    expect(await rowsOf(examOrderId)).toHaveLength(3);
  });

  it("answers 409 to values racing the cancellation of the order", async () => {
    const examOrderId = await newOrder();
    const [cancelled, recorded] = await raceBehindLock({
      observer: databases.owner,
      open: inScope(clinic.scope),
      hold: async (tx) => {
        await lockExamOrder(tx, examOrderId);
      },
      racers: [
        () =>
          updateExamOrder(clinic.scope, doctor, examOrderId, { status: "CANCELLED" }, CLIENT_META),
        () => recordExamResultValues(clinic.scope, doctor, examOrderId, HEMOGRAMA, CLIENT_META),
      ],
    });

    expect(fulfilledValue(cancelled)).toMatchObject({ status: "CANCELLED" });
    expect(rejectionReason(recorded)).toBeInstanceOf(ExamOrderCancelledError);
    expect(await rowsOf(examOrderId)).toHaveLength(0);
  });

  describe("Registrar resultado externo", () => {
    const external = {
      examName: "Perfil lipídico",
      collectedAt: "2026-11-30",
      values: [
        { code: "CHOLESTEROL_TOTAL", value: 230 },
        { code: "HDL", value: 52 },
      ],
    };

    it("offers the empty table of the exam before any order exists", async () => {
      const template = await getExternalExamResultTemplate(clinic.scope, doctor, graph.patientId, {
        examName: "Perfil lipídico",
      });
      expect(template.examOrder).toBeNull();
      expect(template.panelCodes).toEqual(["CHOLESTEROL_TOTAL", "HDL", "LDL", "TRIGLYCERIDES"]);
      expect(
        await rejection(
          getExternalExamResultTemplate(clinic.scope, secretary, graph.patientId, {
            examName: "TSH",
          }),
        ),
      ).toBeInstanceOf(AuthorizationError);
    });

    it("creates the order already received, marked external, with its values in one transaction", async () => {
      const entry = await recordExternalExamResult(
        clinic.scope,
        doctor,
        graph.patientId,
        external,
        CLIENT_META,
      );

      expect(entry.examOrder).toMatchObject({
        status: "RESULT_RECEIVED",
        externalRequest: true,
        resultDate: "2026-11-30",
      });
      expect(entry.panel?.code).toBe("LIPID_PANEL");
      const [order] = await clinic.scope.run((tx) =>
        tx
          .select()
          .from(examOrders)
          .where(eq(examOrders.id, entry.examOrder?.id ?? "")),
      );
      expect(order).toMatchObject({
        encounterId: null,
        requestedByProfessionalId: graph.professionalId,
      });
      expect(await rowsOf(entry.examOrder?.id ?? "")).toHaveLength(2);
      expect(await auditActionsOf(entry.examOrder?.id ?? "")).toEqual(
        expect.arrayContaining(["EXAM_ORDER_CREATED", "EXAM_RESULT_VALUES_RECORDED"]),
      );
    });

    it("leaves no order behind when a value is refused", async () => {
      const before = await clinic.scope.run((tx) =>
        tx
          .select({ id: examOrders.id })
          .from(examOrders)
          .where(eq(examOrders.examName, "Ferritina")),
      );
      expect(
        await rejection(
          recordExternalExamResult(
            clinic.scope,
            doctor,
            graph.patientId,
            {
              examName: "Ferritina",
              collectedAt: "2026-11-30",
              values: [{ code: "FERRITIN", value: -3 }],
            },
            CLIENT_META,
          ),
        ),
      ).toBeInstanceOf(ClinicalValidationError);
      const after = await clinic.scope.run((tx) =>
        tx
          .select({ id: examOrders.id })
          .from(examOrders)
          .where(eq(examOrders.examName, "Ferritina")),
      );
      expect(after).toHaveLength(before.length);
    });

    it("records two simultaneous submissions of the same external result once", async () => {
      const input = { ...external, examName: "Hepatograma", values: [{ code: "ALT", value: 88 }] };
      const submit = () =>
        recordExternalExamResult(clinic.scope, doctor, graph.patientId, input, CLIENT_META);
      const [first, second] = await raceBehindLock({
        observer: databases.owner,
        open: inScope(clinic.scope),
        hold: (tx) => lockPatient(tx, graph.patientId),
        racers: [submit, submit],
      });

      const orders = await clinic.scope.run((tx) =>
        tx
          .select({ id: examOrders.id })
          .from(examOrders)
          .where(
            and(eq(examOrders.patientId, graph.patientId), eq(examOrders.examName, "Hepatograma")),
          ),
      );
      expect(orders).toHaveLength(1);
      const orderId = orders[0]?.id ?? "";
      expect(fulfilledValue(first)).toMatchObject({ examOrder: { id: orderId } });
      expect(fulfilledValue(second)).toMatchObject({ examOrder: { id: orderId } });
      expect(await rowsOf(orderId)).toHaveLength(1);
    });

    it("is refused to reception", async () => {
      expect(
        await rejection(
          recordExternalExamResult(clinic.scope, secretary, graph.patientId, external, CLIENT_META),
        ),
      ).toBeInstanceOf(AuthorizationError);
    });
  });

  it("flags an order with abnormal values in the inbox and the patient summary, keeping orders without values unflagged", async () => {
    const abnormal = await newOrder();
    await recordExamResultValues(clinic.scope, doctor, abnormal, HEMOGRAMA, CLIENT_META);
    const normal = await newOrder("Glicemia de Jejum");
    await recordExamResultValues(
      clinic.scope,
      doctor,
      normal,
      { collectedAt: "2026-12-08", values: [{ code: "GLUCOSE_FASTING", value: 88 }] },
      CLIENT_META,
    );
    const withoutValues = await newOrder("Raio-X de Tórax PA e Perfil");

    const inbox = await getProfessionalInbox(clinic.scope, doctor, CLIENT_META);
    const results = inbox.items.flatMap((item) =>
      item.kind === "EXAM_RESULT_TO_REVIEW" ? [item] : [],
    );
    expect(results.find((item) => item.examOrderId === abnormal)?.abnormalValues).toBe(true);
    expect(results.find((item) => item.examOrderId === normal)?.abnormalValues).toBe(false);

    const summary = await getPatientSummary(clinic.scope, doctor, graph.patientId, {}, CLIENT_META);
    const recent = summary.medical?.pendingResults.recent ?? [];
    expect(recent.find((exam) => exam.examOrderId === withoutValues)?.abnormalValues).toBe(false);
    expect(recent.find((exam) => exam.examOrderId === normal)?.abnormalValues).toBe(false);
    expect(recent.find((exam) => exam.examOrderId === abnormal)?.abnormalValues).toBe(true);
  });

  it("sends a reviewed order back to review when a value is corrected or retracted (audited)", async () => {
    const examOrderId = await newOrder();
    await recordExamResultValues(clinic.scope, doctor, examOrderId, HEMOGRAMA, CLIENT_META);
    const reviewed = await updateExamOrder(
      clinic.scope,
      doctor,
      examOrderId,
      { resultClassification: "ABNORMAL" },
      CLIENT_META,
    );
    expect(reviewed).toMatchObject({ status: "REVIEWED" });

    // An identical resubmission changes nothing, so the review stands.
    const unchanged = await recordExamResultValues(
      clinic.scope,
      doctor,
      examOrderId,
      HEMOGRAMA,
      CLIENT_META,
    );
    expect(unchanged.examOrder).toMatchObject({ status: "REVIEWED" });

    const corrected = await recordExamResultValues(
      clinic.scope,
      doctor,
      examOrderId,
      { collectedAt: "2026-12-08", values: [{ code: "PLATELETS", value: 900 }] },
      CLIENT_META,
    );
    expect(corrected.examOrder).toMatchObject({ status: "RESULT_RECEIVED" });
    const [stored] = await databases.owner
      .select({
        reviewedAt: examOrders.reviewedAt,
        reviewedBy: examOrders.reviewedByProfessionalId,
      })
      .from(examOrders)
      .where(eq(examOrders.id, examOrderId));
    expect(stored).toEqual({ reviewedAt: null, reviewedBy: null });
    const inbox = await getProfessionalInbox(clinic.scope, doctor, CLIENT_META);
    expect(
      inbox.items.some(
        (item) => item.kind === "EXAM_RESULT_TO_REVIEW" && item.examOrderId === examOrderId,
      ),
    ).toBe(true);

    const recorded = await databases.owner
      .select({ metadata: auditLogs.metadata })
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.resourceId, examOrderId),
          eq(auditLogs.action, "EXAM_RESULT_VALUES_RECORDED"),
        ),
      );
    expect(recorded.map((row) => row.metadata)).toContainEqual(
      expect.objectContaining({
        previousStatus: "REVIEWED",
        status: "RESULT_RECEIVED",
        reviewReopened: true,
      }),
    );

    await updateExamOrder(
      clinic.scope,
      doctor,
      examOrderId,
      { resultClassification: "ABNORMAL", acknowledgeCriticalValues: true },
      CLIENT_META,
    );
    const retracted = await recordExamResultValues(
      clinic.scope,
      doctor,
      examOrderId,
      { collectedAt: "2026-12-08", values: [{ code: "LEUKOCYTES", value: null }] },
      CLIENT_META,
    );
    expect(retracted.examOrder).toMatchObject({ status: "RESULT_RECEIVED" });
  });

  it("reopens the review when a correction lands right behind it", async () => {
    const examOrderId = await newOrder();
    await recordExamResultValues(clinic.scope, doctor, examOrderId, HEMOGRAMA, CLIENT_META);
    const [reviewed, corrected] = await raceBehindLock({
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
            { resultClassification: "ABNORMAL" },
            CLIENT_META,
          ),
        () =>
          recordExamResultValues(
            clinic.scope,
            doctor,
            examOrderId,
            { collectedAt: "2026-12-08", values: [{ code: "HEMOGLOBIN", value: 7.1 }] },
            CLIENT_META,
          ),
      ],
    });

    expect(fulfilledValue(reviewed)).toMatchObject({ status: "REVIEWED" });
    expect(fulfilledValue(corrected)).toMatchObject({ examOrder: { status: "RESULT_RECEIVED" } });
  });

  it("keeps result_classification for an exam reviewed without values", async () => {
    const imaging = await newOrder("Raio-X de Tórax PA e Perfil");
    const reviewed = await updateExamOrder(
      clinic.scope,
      doctor,
      imaging,
      { resultClassification: "ABNORMAL" },
      CLIENT_META,
    );
    expect(reviewed).toMatchObject({ status: "REVIEWED", resultClassification: "ABNORMAL" });
  });
});
