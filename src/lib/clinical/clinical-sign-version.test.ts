import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { lockEncounter } from "@/db/row-locks";
import { clinicalRecords } from "@/db/schema";
import type { AuthActor } from "@/lib/auth/roles";
import { fulfilledValue, inScope, raceBehindLock, rejectionReason } from "@/test/concurrency";
import { doctorActor } from "@/test/test-actors";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { EncounterGraph, TestClinic, TestDatabases } from "@/test/test-clinic";
import { ClinicalRecordStaleError } from "./clinical-errors";
import { createClinicalRecord, signClinicalRecord, updateClinicalRecord } from "./clinical-service";

/**
 * Ticket fiabilidad/02: the signature covers the version the doctor reviewed. A save from another
 * tab between this tab's last save and the signature is refused with 409 instead of being signed.
 */
describe("signClinicalRecord with the expected version", () => {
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

  async function newDraft(subjective: string) {
    const encounterId = await clinic.fixtures.encounter({
      patientId: graph.patientId,
      professionalId: graph.professionalId,
      specialtyId: graph.specialtyId,
      roomId: graph.roomId,
    });
    return createClinicalRecord(clinic.scope, doctor, {
      encounterId,
      subjective,
      specialtyPayload: { specialty: "CLINICA_GERAL", schemaVersion: 2, values: {} },
    });
  }

  async function statusOf(recordId: string) {
    const [row] = await databases.owner
      .select({ status: clinicalRecords.status, subjective: clinicalRecords.subjective })
      .from(clinicalRecords)
      .where(eq(clinicalRecords.id, recordId));
    return row;
  }

  it("signs when the record is still the version the doctor reviewed", async () => {
    const draft = await newDraft("Revisado");

    const signed = await signClinicalRecord(clinic.scope, doctor, draft.id, undefined, {
      expectedUpdatedAt: draft.updatedAt.toISOString(),
    });

    expect(signed.status).toBe("SIGNED");
  });

  it("refuses with 409 when another tab saved after the reviewed version", async () => {
    const draft = await newDraft("Versão revisada");
    await updateClinicalRecord(clinic.scope, doctor, draft.id, { subjective: "Outra aba" });

    const refusal = signClinicalRecord(clinic.scope, doctor, draft.id, undefined, {
      expectedUpdatedAt: draft.updatedAt.toISOString(),
    });

    await expect(refusal).rejects.toBeInstanceOf(ClinicalRecordStaleError);
    await expect(refusal).rejects.toMatchObject({ statusCode: 409 });
    expect(await statusOf(draft.id)).toEqual({ status: "DRAFT", subjective: "Outra aba" });
  });

  it("never signs the text of a save that races the signature", async () => {
    const draft = await newDraft("Versão revisada");

    const [signature] = await raceBehindLock({
      observer: databases.owner,
      open: inScope(clinic.scope),
      // The other tab's save holds the record's row and changes its text and version.
      hold: (tx) =>
        tx
          .update(clinicalRecords)
          .set({ subjective: "Texto de outra aba", updatedAt: new Date() })
          .where(eq(clinicalRecords.id, draft.id)),
      racers: [
        () =>
          signClinicalRecord(clinic.scope, doctor, draft.id, undefined, {
            expectedUpdatedAt: draft.updatedAt.toISOString(),
          }),
      ],
    });

    expect(rejectionReason(signature)).toBeInstanceOf(ClinicalRecordStaleError);
    expect(await statusOf(draft.id)).toEqual({ status: "DRAFT", subjective: "Texto de outra aba" });
  });

  it("signs once when two signatures of the reviewed version race", async () => {
    const draft = await newDraft("Versão revisada");
    const sign = () =>
      signClinicalRecord(clinic.scope, doctor, draft.id, undefined, {
        expectedUpdatedAt: draft.updatedAt.toISOString(),
      });

    const [first, second] = await raceBehindLock({
      observer: databases.owner,
      open: inScope(clinic.scope),
      hold: (tx) => lockEncounter(tx, draft.encounterId),
      racers: [sign, sign],
    });

    expect(fulfilledValue(first)).toMatchObject({ status: "SIGNED" });
    expect(rejectionReason(second)).toMatchObject({ statusCode: 409 });
  });
});
