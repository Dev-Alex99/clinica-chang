import { eq } from "drizzle-orm";
import { appointments, cid10Codes, encounters } from "@/db/schema";
import type { EncounterPriority } from "@/db/schema/enums";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { createClinicalRecord, updateClinicalRecord } from "@/lib/clinical/clinical-service";
import { transitionEncounter } from "@/lib/encounters/encounter-service";
import { doctorActor } from "./test-actors";
import type { EncounterGraph, TestClinic, TestDatabases } from "./test-clinic";

export const CLOSE_TEST_CID = "J06.9";

/** CID-10 is a global catalogue: the code the one-click close tests promote. */
export async function ensureCloseTestCid(databases: TestDatabases): Promise<void> {
  await databases.owner
    .insert(cid10Codes)
    .values([
      {
        code: CLOSE_TEST_CID,
        descriptionPt: "Infecção aguda das vias aéreas superiores",
        category: "J06",
      },
    ])
    .onConflictDoNothing({ target: cid10Codes.code });
}

export interface ConsultInProgress {
  readonly graph: EncounterGraph;
  readonly doctor: AuthActor;
  /** The draft's `updatedAt` after the doctor's last save. */
  readonly recordUpdatedAt: string;
  readonly encounterVersion: number;
}

/**
 * A consultation the doctor has called, started and written (SOAP, BP 120/80 and a primary CID):
 * the state "Assinar, finalizar e chamar próximo" closes.
 */
export async function consultInProgress(
  clinic: TestClinic,
  clientMeta: RequestClientMetadata,
): Promise<ConsultInProgress> {
  const graph = await clinic.fixtures.encounterGraph();
  const doctor = doctorActor(graph);
  // The reception checked the patient in from the appointment.
  await clinic.scope.run((tx) =>
    tx
      .update(appointments)
      .set({ status: "CHECKED_IN" })
      .where(eq(appointments.id, graph.appointmentId)),
  );
  const called = await transitionEncounter(
    clinic.scope,
    doctor,
    graph.encounterId,
    { targetStatus: "CALLED", version: 1 },
    clientMeta,
  );
  const started = await transitionEncounter(
    clinic.scope,
    doctor,
    graph.encounterId,
    { targetStatus: "IN_PROGRESS", version: called.version },
    clientMeta,
  );
  const draft = await updateClinicalRecord(
    clinic.scope,
    doctor,
    graph.clinicalRecordId,
    {
      subjective: "Dor de garganta há 2 dias.",
      objective: "Orofaringe hiperemiada.",
      vitalSigns: { bpSystolic: 120, bpDiastolic: 80 },
      primaryCid10Code: CLOSE_TEST_CID,
      // The graph's record is a v1 draft: it keeps its version (review I12).
      specialtyPayload: { specialty: "CLINICA_GERAL", schemaVersion: 1 },
    },
    clientMeta,
  );
  return {
    graph,
    doctor,
    recordUpdatedAt: draft.updatedAt.toISOString(),
    encounterVersion: started.version,
  };
}

/** Another patient checked into the same doctor's queue (WAITING), with its legal priority. */
export async function waitingPatient(
  clinic: TestClinic,
  databases: TestDatabases,
  graph: EncounterGraph,
  priorityLevel: EncounterPriority = "NORMAL",
): Promise<string> {
  const patientId = await clinic.fixtures.patient();
  const encounterId = await clinic.fixtures.encounter({
    patientId,
    professionalId: graph.professionalId,
    specialtyId: graph.specialtyId,
    roomId: graph.roomId,
  });
  if (priorityLevel !== "NORMAL") {
    await databases.owner
      .update(encounters)
      .set({ priorityLevel })
      .where(eq(encounters.id, encounterId));
  }
  return encounterId;
}

/** A second consultation the same doctor has open (another tab), on a new patient. */
export async function secondConsultOf(
  clinic: TestClinic,
  first: ConsultInProgress,
  clientMeta: RequestClientMetadata,
): Promise<ConsultInProgress> {
  const patientId = await clinic.fixtures.patient();
  const encounterId = await clinic.fixtures.encounter({
    patientId,
    professionalId: first.graph.professionalId,
    specialtyId: first.graph.specialtyId,
    roomId: first.graph.roomId,
  });
  const called = await transitionEncounter(
    clinic.scope,
    first.doctor,
    encounterId,
    { targetStatus: "CALLED", version: 1 },
    clientMeta,
  );
  const started = await transitionEncounter(
    clinic.scope,
    first.doctor,
    encounterId,
    { targetStatus: "IN_PROGRESS", version: called.version },
    clientMeta,
  );
  const draft = await createClinicalRecord(
    clinic.scope,
    first.doctor,
    {
      encounterId,
      subjective: "Tosse seca.",
      specialtyPayload: { specialty: "CLINICA_GERAL", schemaVersion: 2, values: {} },
    },
    clientMeta,
  );
  return {
    graph: { ...first.graph, patientId, encounterId, clinicalRecordId: draft.id },
    doctor: first.doctor,
    recordUpdatedAt: draft.updatedAt.toISOString(),
    encounterVersion: started.version,
  };
}
