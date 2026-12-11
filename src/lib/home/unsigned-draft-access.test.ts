import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auditLogs, chartAccessGrants, encounters } from "@/db/schema";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { ChartAccessReasonRequiredError } from "@/lib/clinical/chart-access";
import {
  createClinicalRecord,
  listClinicalRecords,
  signClinicalRecord,
} from "@/lib/clinical/clinical-service";
import { EncounterNotFoundError } from "@/lib/encounters/encounter-errors";
import {
  createPsychologyRecord,
  listPatientPsychologyRecords,
} from "@/lib/psychology/psychology-service";
import { doctorActor, psychologistActor } from "@/test/test-actors";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { EncounterGraph, TestClinic, TestDatabases } from "@/test/test-clinic";
import { openOwnDraftForCompletion } from "./unsigned-draft-access";

const META: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-unsigned-draft-access",
};
const THREE_DAYS_MS = 3 * 86_400_000;

async function rejection(attempt: Promise<unknown>): Promise<unknown> {
  return attempt.then(
    () => null,
    (error: unknown) => error,
  );
}

describe("opening an unsigned draft of an earlier day from the inbox (review I7)", () => {
  let databases: TestDatabases;
  let clinic: TestClinic;
  let graph: EncounterGraph;
  let doctor: AuthActor;

  beforeAll(async () => {
    databases = openTestDatabases();
    clinic = await createTestClinic(databases);
    graph = await clinic.fixtures.encounterGraph();
    doctor = doctorActor(graph);
  });

  afterAll(async () => {
    await databases.end();
  });

  /** Moves an encounter to three days ago: its professional no longer holds the chart by it. */
  async function makeEarlier(encounterId: string): Promise<void> {
    await databases.owner
      .update(encounters)
      .set({ checkedInAt: new Date(Date.now() - THREE_DAYS_MS) })
      .where(eq(encounters.id, encounterId));
  }

  /** A patient whose only encounter, three days ago, holds the doctor's draft. */
  async function earlierDraft(): Promise<{
    patientId: string;
    encounterId: string;
    recordId: string;
  }> {
    const patientId = await clinic.fixtures.patient();
    const encounterId = await clinic.fixtures.encounter({
      patientId,
      professionalId: graph.professionalId,
      specialtyId: graph.specialtyId,
      roomId: graph.roomId,
    });
    const record = await createClinicalRecord(clinic.scope, doctor, {
      encounterId,
      subjective: "Cefaleia há dois dias.",
      specialtyPayload: { specialty: "CLINICA_GERAL", schemaVersion: 2, values: {} },
    });
    await makeEarlier(encounterId);
    return { patientId, encounterId, recordId: record.id };
  }

  it("lets the doctor open and finish their own draft, through an audited access", async () => {
    const { patientId, encounterId, recordId } = await earlierDraft();
    expect(
      await rejection(listClinicalRecords(clinic.scope, doctor, { encounterId }, META)),
    ).toBeInstanceOf(ChartAccessReasonRequiredError);

    const opened = await openOwnDraftForCompletion(clinic.scope, doctor, encounterId, META);

    expect(opened).toEqual({ patientId, basis: "GRANT" });
    const records = await listClinicalRecords(clinic.scope, doctor, { encounterId }, META);
    expect(records.map((record) => record.id)).toEqual([recordId]);
    await signClinicalRecord(clinic.scope, doctor, recordId, META);
    const grants = await databases.owner
      .select({
        reasonCode: chartAccessGrants.reasonCode,
        reasonNote: chartAccessGrants.reasonNote,
      })
      .from(chartAccessGrants)
      .where(eq(chartAccessGrants.patientId, patientId));
    expect(grants).toEqual([{ reasonCode: "CONTINUITY_OF_CARE", reasonNote: null }]);
    const audits = await databases.owner
      .select({ metadata: auditLogs.metadata })
      .from(auditLogs)
      .where(and(eq(auditLogs.patientId, patientId), eq(auditLogs.action, "CHART_ACCESS_GRANTED")));
    expect(audits).toEqual([
      {
        metadata: {
          reasonCode: "CONTINUITY_OF_CARE",
          encounterId,
          implicitBasis: "OWN_UNSIGNED_DRAFT",
        },
      },
    ]);
  });

  it("adds no second access when the doctor opens the same draft again", async () => {
    const { patientId, encounterId } = await earlierDraft();

    await openOwnDraftForCompletion(clinic.scope, doctor, encounterId, META);
    await openOwnDraftForCompletion(clinic.scope, doctor, encounterId, META);

    const grants = await databases.owner
      .select({ id: chartAccessGrants.id })
      .from(chartAccessGrants)
      .where(eq(chartAccessGrants.patientId, patientId));
    expect(grants).toHaveLength(1);
  });

  it("grants nothing for a signed record, or for another doctor's draft: 403 with the reason dialog", async () => {
    const signed = await earlierDraft();
    await databases.owner
      .update(encounters)
      .set({ checkedInAt: new Date() })
      .where(eq(encounters.id, signed.encounterId));
    await signClinicalRecord(clinic.scope, doctor, signed.recordId, META);
    await makeEarlier(signed.encounterId);
    const colleagues = await earlierDraft();
    const colleague = doctorActor(await clinic.fixtures.professional({ councilType: "CRM" }));

    expect(
      await rejection(openOwnDraftForCompletion(clinic.scope, doctor, signed.encounterId, META)),
    ).toBeInstanceOf(ChartAccessReasonRequiredError);
    expect(
      await rejection(
        openOwnDraftForCompletion(clinic.scope, colleague, colleagues.encounterId, META),
      ),
    ).toBeInstanceOf(ChartAccessReasonRequiredError);
    const grants = await databases.owner
      .select({ id: chartAccessGrants.id })
      .from(chartAccessGrants)
      .where(inArray(chartAccessGrants.patientId, [signed.patientId, colleagues.patientId]));
    expect(grants).toEqual([]);
  });

  it("does not find an encounter of another clinic (404)", async () => {
    const { encounterId } = await earlierDraft();
    const other = await createTestClinic(databases);
    const otherDoctor = doctorActor(await other.fixtures.encounterGraph());

    expect(
      await rejection(openOwnDraftForCompletion(other.scope, otherDoctor, encounterId, META)),
    ).toBeInstanceOf(EncounterNotFoundError);
  });

  it("lets the psychologist open her own unsigned session of an earlier day", async () => {
    const psychologySpecialtyId = await clinic.fixtures.specialty({ recordDomain: "PSYCHOLOGY" });
    const psychologistFixture = await clinic.fixtures.professional({ councilType: "CRP" });
    const psychologist = psychologistActor(psychologistFixture);
    const patientId = await clinic.fixtures.patient();
    const encounterId = await clinic.fixtures.encounter({
      patientId,
      professionalId: psychologistFixture.professionalId,
      specialtyId: psychologySpecialtyId,
      roomId: graph.roomId,
    });
    const session = await createPsychologyRecord(
      clinic.scope,
      psychologist,
      patientId,
      {
        encounterId,
        content: { schemaVersion: 1, demandOrComplaint: "Queixa.", sessionEvolution: "Evolução." },
      },
      META,
    );
    await makeEarlier(encounterId);

    const opened = await openOwnDraftForCompletion(clinic.scope, psychologist, encounterId, META);

    expect(opened).toEqual({ patientId, basis: "GRANT" });
    const sessions = await listPatientPsychologyRecords(
      clinic.scope,
      psychologist,
      patientId,
      META,
    );
    expect(sessions.map((record) => record.id)).toEqual([session.id]);
  });
});
