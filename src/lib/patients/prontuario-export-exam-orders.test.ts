import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { users } from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { createExamOrder, updateExamOrder } from "@/lib/clinical/exam-orders-service";
import { recordExamResultValues } from "@/lib/clinical/exam-result-values-service";
import { formatDateTimeBahiaPtBr } from "@/lib/documents/pdf-renderer";
import { grantTestChartAccess } from "@/test/chart-access";
import { extractPdfRawStreamText } from "@/test/pdf-text";
import { doctorActor } from "@/test/test-actors";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { TestClinic, TestDatabases } from "@/test/test-clinic";
import { exportPatientIntegralProntuarioPdf } from "./prontuario-export";
import { describeExportExamOrder } from "./prontuario-export-exam-orders";
import type { ExportExamOrderItem } from "./prontuario-export-exam-orders";

const CLIENT_META: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-prontuario-export-exam-orders",
};

describe("describeExportExamOrder (unit)", () => {
  const baseOrder: ExportExamOrderItem = {
    id: "0193a1b2-0000-7000-8000-000000000001",
    examName: "Potássio Sérico",
    examCategory: "Laboratorial",
    clinicalIndication: null,
    status: "REVIEWED",
    resultSummary: null,
    resultClassification: "ABNORMAL",
    resultDate: "2026-12-28",
    createdAt: new Date("2026-12-28T12:00:00.000Z"),
    reviewedAt: new Date("2026-12-28T15:30:00.000Z"),
    reviewedByName: "Dra. Mariana Oliveira",
    requestedByName: "Dr. Carlos Chang",
    attachmentFileName: null,
    hasCriticalValues: true,
  };

  it("includes 'Valor crítico ciente: <prof> em <data>' for a reviewed critical exam", () => {
    const { detail } = describeExportExamOrder(baseOrder);
    expect(detail).toContain(
      `Valor crítico ciente: Dra. Mariana Oliveira em ${formatDateTimeBahiaPtBr(baseOrder.reviewedAt!)}`,
    );
  });

  it("omits 'Valor crítico ciente' for non-critical or unreviewed exams", () => {
    expect(
      describeExportExamOrder({ ...baseOrder, hasCriticalValues: false }).detail,
    ).not.toContain("Valor crítico ciente:");
    expect(
      describeExportExamOrder({
        ...baseOrder,
        status: "RESULT_RECEIVED",
        reviewedAt: null,
        reviewedByName: null,
      }).detail,
    ).not.toContain("Valor crítico ciente:");
  });
});

describe("LGPD integral export: critical value acknowledgment in exam orders (T-LAB-6)", () => {
  let databases: TestDatabases;
  let clinic: TestClinic;
  let doctor: AuthActor;
  let patientId: string;
  const runSuffix = generateUuidV7().replace(/-/g, "").slice(-10);
  const doctorName = `Dra. Ciente Critico ${runSuffix}`;

  beforeAll(async () => {
    databases = openTestDatabases();
    clinic = await createTestClinic(databases);

    const graph = await clinic.fixtures.encounterGraph();
    await databases.owner
      .update(users)
      .set({ fullName: doctorName })
      .where(eq(users.id, graph.userId));

    doctor = doctorActor(graph);
    patientId = graph.patientId;
    await grantTestChartAccess(clinic.scope, doctor, patientId);
  });

  afterAll(async () => {
    await databases.end();
  });

  it("prints 'Valor crítico ciente: <profissional> em <data>' only for reviewed exams with critical values", async () => {
    const criticalOrder = await createExamOrder(
      clinic.scope,
      doctor,
      { patientId, examName: `Potássio Crítico ${runSuffix}` },
      CLIENT_META,
    );
    await recordExamResultValues(
      clinic.scope,
      doctor,
      criticalOrder.id,
      { collectedAt: "2026-12-28", values: [{ code: "POTASSIUM", value: 6.7 }] },
      CLIENT_META,
    );
    const reviewedCritical = await updateExamOrder(
      clinic.scope,
      doctor,
      criticalOrder.id,
      { status: "REVIEWED", acknowledgeCriticalValues: true },
      CLIENT_META,
    );

    const routineOrder = await createExamOrder(
      clinic.scope,
      doctor,
      { patientId, examName: `Ureia Rotina ${runSuffix}` },
      CLIENT_META,
    );
    await recordExamResultValues(
      clinic.scope,
      doctor,
      routineOrder.id,
      { collectedAt: "2026-12-28", values: [{ code: "UREA", value: 32 }] },
      CLIENT_META,
    );
    await updateExamOrder(
      clinic.scope,
      doctor,
      routineOrder.id,
      { status: "REVIEWED" },
      CLIENT_META,
    );

    const exported = await exportPatientIntegralProntuarioPdf(
      clinic.scope,
      doctor,
      patientId,
      CLIENT_META,
    );
    const extracted = await extractPdfRawStreamText(exported.pdfBytes);
    // Line wrapping in pdf-lib can split a detail sentence across two `<HEX> Tj` lines.
    const normalized = extracted.replace(/\s+/g, " ");
    const expectedLine = `Valor crítico ciente: ${doctorName} em ${formatDateTimeBahiaPtBr(reviewedCritical.reviewedAt!)}`;

    expect(normalized).toContain(`Potássio Crítico ${runSuffix}`);
    expect(normalized).toContain(`Ureia Rotina ${runSuffix}`);
    expect(normalized).toContain(expectedLine);
    expect(normalized.split("Valor crítico ciente:").length - 1).toBe(1);
  });
});
