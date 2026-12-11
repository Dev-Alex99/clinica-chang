import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { getProfessionalInbox } from "@/lib/home/professional-inbox-service";
import { doctorActor } from "@/test/test-actors";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { EncounterGraph, TestClinic, TestDatabases } from "@/test/test-clinic";
import { ClinicalValidationError } from "./clinical-service";
import { createExamOrder } from "./exam-orders-service";
import { recordExamResultValues } from "./exam-result-values-service";
import { getPatientSummary } from "./patient-summary-service";

const CLIENT_META: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-exam-result-critical-values",
};

describe("critical values and units of lab results (ticket 21, L2/L3)", () => {
  let databases: TestDatabases;
  let clinic: TestClinic;
  let graph: EncounterGraph;
  let doctor: AuthActor;

  async function newOrder(examName: string): Promise<string> {
    const order = await createExamOrder(
      clinic.scope,
      doctor,
      { patientId: graph.patientId, encounterId: graph.encounterId, examName },
      CLIENT_META,
    );
    return order.id;
  }

  beforeAll(async () => {
    databases = openTestDatabases();
    clinic = await createTestClinic(databases);
    graph = await clinic.fixtures.encounterGraph();
    doctor = doctorActor(graph);
  });

  afterAll(async () => {
    await databases.end();
  });

  it("reads a potassium of 7,0 as critical even against the lab's own range, and a glucose of 40 as critically low", async () => {
    const renal = await newOrder("Potássio");
    const entry = await recordExamResultValues(
      clinic.scope,
      doctor,
      renal,
      {
        collectedAt: "2026-12-08",
        values: [
          { code: "POTASSIUM", value: 7, unit: "mmol/L", referenceLow: 3.5, referenceHigh: 5.5 },
        ],
      },
      CLIENT_META,
    );
    expect(
      entry.analytes.find((analyte) => analyte.code === "POTASSIUM")?.current?.interpretation,
    ).toBe("CRITICAL_HIGH");
    expect(entry.hasCriticalValues).toBe(true);

    const glucose = await newOrder("Glicemia de Jejum");
    const glucoseEntry = await recordExamResultValues(
      clinic.scope,
      doctor,
      glucose,
      { collectedAt: "2026-12-08", values: [{ code: "GLUCOSE_FASTING", value: 40 }] },
      CLIENT_META,
    );
    expect(
      glucoseEntry.analytes.find((analyte) => analyte.code === "GLUCOSE_FASTING")?.current
        ?.interpretation,
    ).toBe("CRITICAL_LOW");
  });

  it("marks the critical order apart from a merely abnormal one in the inbox and the patient summary", async () => {
    const critical = await newOrder("Sódio");
    await recordExamResultValues(
      clinic.scope,
      doctor,
      critical,
      { collectedAt: "2026-12-08", values: [{ code: "SODIUM", value: 115 }] },
      CLIENT_META,
    );
    const abnormal = await newOrder("Ureia");
    await recordExamResultValues(
      clinic.scope,
      doctor,
      abnormal,
      { collectedAt: "2026-12-08", values: [{ code: "UREA", value: 60 }] },
      CLIENT_META,
    );

    const inbox = await getProfessionalInbox(clinic.scope, doctor, CLIENT_META);
    const results = inbox.items.flatMap((item) =>
      item.kind === "EXAM_RESULT_TO_REVIEW" ? [item] : [],
    );
    expect(results.find((item) => item.examOrderId === critical)).toMatchObject({
      abnormalValues: true,
      criticalValues: true,
    });
    expect(results.find((item) => item.examOrderId === abnormal)).toMatchObject({
      abnormalValues: true,
      criticalValues: false,
    });

    const summary = await getPatientSummary(clinic.scope, doctor, graph.patientId, {}, CLIENT_META);
    const recent = summary.medical?.pendingResults.recent ?? [];
    expect(recent.find((exam) => exam.examOrderId === critical)).toMatchObject({
      abnormalValues: true,
      criticalValues: true,
    });
    expect(recent.find((exam) => exam.examOrderId === abnormal)).toMatchObject({
      abnormalValues: true,
      criticalValues: false,
    });
  });

  it("refuses (422) a value typed against a unit other than the analyte's, writing nothing", async () => {
    const order = await newOrder("Proteína C Reativa (PCR)");
    const attempt = recordExamResultValues(
      clinic.scope,
      doctor,
      order,
      { collectedAt: "2026-12-08", values: [{ code: "CRP", value: 1.2, unit: "mg/dL" }] },
      CLIENT_META,
    );
    await expect(attempt).rejects.toBeInstanceOf(ClinicalValidationError);
    await expect(attempt).rejects.toThrow(/mg\/L/);

    const accepted = await recordExamResultValues(
      clinic.scope,
      doctor,
      order,
      { collectedAt: "2026-12-08", values: [{ code: "CRP", value: 12, unit: "mg/L" }] },
      CLIENT_META,
    );
    expect(accepted.analytes.find((analyte) => analyte.code === "CRP")?.current).toMatchObject({
      value: 12,
      interpretation: "HIGH",
    });
  });
});
