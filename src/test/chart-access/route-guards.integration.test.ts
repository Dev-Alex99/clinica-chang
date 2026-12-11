import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auditLogs, encounters } from "@/db/schema";
import {
  LocalFilesystemAttachmentStorage,
  uploadAttachment,
} from "@/lib/attachments/attachment-service";
import { createPatientAllergy } from "@/lib/clinical/allergies-service";
import {
  listPendingAllergyReports,
  recordOnboardingAllergyReport,
} from "@/lib/clinical/allergy-report-service";
import { ChartAccessReasonRequiredError } from "@/lib/clinical/chart-access";
import { createClinicalRecord } from "@/lib/clinical/clinical-service";
import { createPatientCondition } from "@/lib/clinical/conditions-service";
import { createExamOrder } from "@/lib/clinical/exam-orders-service";
import { createPatientMedication } from "@/lib/clinical/medications-service";
import { createConsentTerm } from "@/lib/consents/consent-service";
import { getTcleTemplate } from "@/lib/consents/tcle-templates";
import { createClinicalDocument } from "@/lib/documents/document-service";
import { recordImmunotherapyDose } from "@/lib/immunotherapy/immunotherapy-dose-service";
import { startImmunotherapyCourse } from "@/lib/immunotherapy/immunotherapy-service";
import { createOnboardingLink } from "@/lib/onboarding/onboarding-service";
import { LocalFilesystemObjectStore } from "@/lib/storage/local-object-store";
import { outcomeOf } from "@/test/isolation/service-probe";
import { grantTestChartAccess } from "../chart-access";
import { doctorActor, secretaryActor } from "../test-actors";
import { createTestClinic, openTestDatabases } from "../test-clinic";
import type { TestDatabases } from "../test-clinic";
import { API_ROUTE_GUARDS, PROBE_META } from "./route-guards";
import type { ChartProbe, ChartProbeWorld } from "./route-guards";

const THREE_DAYS_MS = 3 * 86_400_000;
const PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);

const CHART_PROBES: ReadonlyArray<readonly [string, ChartProbe]> = Object.entries(
  API_ROUTE_GUARDS,
).flatMap(([method, guard]) =>
  guard.guard === "chart" ? guard.probes.map((probe) => [method, probe] as const) : [],
);

/**
 * Spec 03, ticket 20: every API route that reads or writes a patient's clinical data goes through
 * the chart. The patient's own doctor, once the encounters are no longer today's, is refused on
 * each route with 403 `CHART_ACCESS_REASON_REQUIRED` and the refusal is audited; after a reasoned
 * grant the same calls go through.
 */
describe("chart access on every clinical API route (clinica_chang_test)", () => {
  let databases: TestDatabases;
  let storageDir: string;
  let world: ChartProbeWorld;

  async function deniedAuditCount(): Promise<number> {
    const rows = await databases.owner
      .select({ id: auditLogs.id })
      .from(auditLogs)
      .where(and(eq(auditLogs.patientId, world.patientId), eq(auditLogs.action, "ACCESS_DENIED")));
    return rows.length;
  }

  beforeAll(async () => {
    databases = openTestDatabases();
    storageDir = await mkdtemp(join(tmpdir(), "clinica-chang-chart-routes-"));
    const documentStore = new LocalFilesystemObjectStore(
      join(storageDir, "documents"),
      "test-documents",
    );
    const attachmentStorage = new LocalFilesystemAttachmentStorage(
      join(storageDir, "attachments"),
      "test-attachments",
    );
    const clinic = await createTestClinic(databases);
    const { scope } = clinic;
    const graph = await clinic.fixtures.encounterGraph();
    const doctor = doctorActor(graph);
    // A patient of its own: the graph's raw record has no form payload to list.
    const patientId = await clinic.fixtures.patient();
    const encounterOf = () =>
      clinic.fixtures.encounter({
        patientId,
        professionalId: graph.professionalId,
        specialtyId: graph.specialtyId,
        roomId: graph.roomId,
      });

    // Written while the encounters are today's, so the doctor holds the chart.
    const encounterId = await encounterOf();
    const encounterWithoutRecordId = await encounterOf();
    const record = await createClinicalRecord(scope, doctor, {
      encounterId,
      subjective: "Cefaleia há dois dias.",
      specialtyPayload: { specialty: "CLINICA_GERAL", schemaVersion: 2, values: {} },
    });
    const allergy = await createPatientAllergy(
      scope,
      doctor,
      patientId,
      { category: "MEDICATION", substance: "Penicilina", severity: "SEVERE" },
      PROBE_META,
    );
    const condition = await createPatientCondition(
      scope,
      doctor,
      patientId,
      { description: "Hipertensão" },
      PROBE_META,
    );
    const medication = await createPatientMedication(
      scope,
      doctor,
      patientId,
      { medicationName: "Enalapril 10 mg" },
      PROBE_META,
    );
    const examOrder = await createExamOrder(
      scope,
      doctor,
      { patientId, examName: "Glicemia de jejum" },
      PROBE_META,
    );
    const document = await createClinicalDocument(
      scope,
      doctor,
      {
        encounterId,
        documentType: "MEDICAL_CERTIFICATE",
        body: "Atestado.",
        certificateKind: "COMPARECIMENTO",
      },
      PROBE_META,
      documentStore,
    );
    const attachment = await uploadAttachment(
      scope,
      doctor,
      { patientId, fileName: "exame.png", mimeType: "image/png", data: PNG_BYTES },
      PROBE_META,
      attachmentStorage,
    );
    const link = await createOnboardingLink(
      scope,
      secretaryActor(await clinic.fixtures.user()),
      {},
      PROBE_META,
    );
    await scope.run((tx) =>
      recordOnboardingAllergyReport(tx, {
        patientId,
        onboardingLinkId: link.id,
        reportedText: "Dipirona",
        reportedAt: new Date(),
      }),
    );
    const [allergyReport] = await listPendingAllergyReports(scope, doctor, patientId, PROBE_META);
    if (allergyReport === undefined) {
      throw new Error("Expected a pending allergy report");
    }
    const template = getTcleTemplate("CLINICA_GERAL_PROCEDIMENTO");
    const consent = await createConsentTerm(
      scope,
      doctor,
      { patientId, templateKey: template.key, title: template.title, bodyText: template.bodyText },
      PROBE_META,
    );

    const course = await startImmunotherapyCourse(
      scope,
      doctor,
      patientId,
      {
        allergens: "Ácaros",
        manufacturer: "IPI",
        lotNumber: "L-1",
        concentration: "1:1000",
        phase: "INDUCTION",
        intervalDays: 7,
      },
      PROBE_META,
    );
    const doseEncounterId = await encounterOf();
    await databases.owner
      .update(encounters)
      .set({ status: "IN_PROGRESS" })
      .where(eq(encounters.id, doseEncounterId));
    const dose = await recordImmunotherapyDose(
      scope,
      doctor,
      course.id,
      { encounterId: doseEncounterId, doseMl: 0.1, arm: "LEFT" },
      PROBE_META,
    );

    // A later day: no encounter of the patient is today's any more.
    await databases.owner
      .update(encounters)
      .set({ checkedInAt: new Date(Date.now() - THREE_DAYS_MS) })
      .where(eq(encounters.patientId, patientId));

    world = {
      scope,
      doctor,
      patientId,
      encounterId,
      recordId: record.id,
      encounterWithoutRecordId,
      allergyId: allergy.id,
      allergyReportId: allergyReport.id,
      conditionId: condition.id,
      medicationId: medication.id,
      examOrderId: examOrder.id,
      documentId: document.id,
      attachmentId: attachment.id,
      consentTermId: consent.consent.id,
      immunotherapyCourseId: course.id,
      immunotherapyDoseId: dose.id,
      documentStore,
      attachmentStorage,
    };
  });

  afterAll(async () => {
    await databases.end();
    await rm(storageDir, { recursive: true, force: true });
  });

  it("has probes for the clinical routes", () => {
    expect(CHART_PROBES.length).toBeGreaterThanOrEqual(40);
  });

  it("refuses each clinical route without a basis with 403 CHART_ACCESS_REASON_REQUIRED, and audits it", async () => {
    for (const [method, probe] of CHART_PROBES) {
      const denialsBefore = await deniedAuditCount();
      const outcome = await outcomeOf(() => probe.run(world));

      expect(outcome, `${method}: ${probe.scenario}`).toMatchObject({
        kind: "rejected",
        name: ChartAccessReasonRequiredError.name,
        code: "CHART_ACCESS_REASON_REQUIRED",
        statusCode: 403,
      });
      expect(await deniedAuditCount(), `${method}: ${probe.scenario} audited`).toBe(
        denialsBefore + 1,
      );
    }
  });

  it("lets each clinical route through once the doctor states a reason", async () => {
    await grantTestChartAccess(world.scope, world.doctor, world.patientId);

    for (const [method, probe] of CHART_PROBES) {
      const outcome = await outcomeOf(() => probe.run(world));
      const label = `${method}: ${probe.scenario}`;
      if (probe.withAccess === "resolves") {
        expect(outcome.kind === "resolved" ? outcome.kind : JSON.stringify(outcome), label).toBe(
          "resolved",
        );
      } else {
        const refusal =
          outcome.kind === "rejected" ? `${outcome.name}/${outcome.statusCode ?? "-"}` : "resolved";
        expect(refusal, label).toMatch(/\/(409|422)$/);
      }
    }
  });
});
