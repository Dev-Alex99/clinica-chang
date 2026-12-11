import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { lockEncounter } from "@/db/row-locks";
import { clinicalRecords } from "@/db/schema";
import type { AuthActor } from "@/lib/auth/roles";
import { fulfilledValue, inScope, raceBehindLock, rejectionReason } from "@/test/concurrency";
import { doctorActor } from "@/test/test-actors";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { EncounterGraph, TestClinic, TestDatabases } from "@/test/test-clinic";
import { ClinicalValidationError, createClinicalRecord } from "./clinical-service";

/**
 * One clinical record per encounter: the check runs under the encounter's row lock, so two first
 * saves of one consultation (two tabs, a double click) queue, and the second is refused with the
 * same 422 as a sequential repeat instead of tripping the unique key.
 */
describe("createClinicalRecord: two first saves of one encounter", () => {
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

  it("creates one record and refuses the racing one with ClinicalValidationError", async () => {
    const encounterId = await clinic.fixtures.encounter({
      patientId: graph.patientId,
      professionalId: graph.professionalId,
      specialtyId: graph.specialtyId,
      roomId: graph.roomId,
    });
    const save = (subjective: string) => () =>
      createClinicalRecord(clinic.scope, doctor, {
        encounterId,
        subjective,
        specialtyPayload: { specialty: "CLINICA_GERAL", schemaVersion: 2, values: {} },
      });

    const [first, second] = await raceBehindLock({
      observer: databases.owner,
      open: inScope(clinic.scope),
      hold: (tx) => lockEncounter(tx, encounterId),
      racers: [save("Primeira aba"), save("Segunda aba")],
    });

    expect(fulfilledValue(first)).toMatchObject({ subjective: "Primeira aba" });
    expect(rejectionReason(second)).toBeInstanceOf(ClinicalValidationError);
    const rows = await databases.owner
      .select({ id: clinicalRecords.id })
      .from(clinicalRecords)
      .where(eq(clinicalRecords.encounterId, encounterId));
    expect(rows).toHaveLength(1);
  });
});
