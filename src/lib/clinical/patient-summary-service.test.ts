import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appointments, auditLogs, ciap2Codes, cid10Codes, patientConditions } from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { PatientNotFoundError } from "@/lib/patients/patient-service";
import { doctorActor, secretaryActor } from "@/test/test-actors";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { EncounterGraph, TestClinic, TestDatabases } from "@/test/test-clinic";
import { ChartAccessReasonRequiredError } from "./chart-access";
import { createClinicalRecord, signClinicalRecord } from "./clinical-service";
import { createPatientCondition } from "./conditions-service";
import { createPatientMedication, updatePatientMedication } from "./medications-service";
import { getPatientSummary } from "./patient-summary-service";

const CLIENT_META: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-patient-summary",
};

function isoDateShiftedFromToday(days: number): string {
  const shifted = new Date(Date.now() + days * 86_400_000);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Bahia" }).format(shifted);
}

function psychologistActor(fixture: {
  readonly userId: string;
  readonly professionalId: string;
}): AuthActor {
  return {
    userId: fixture.userId,
    roles: ["PSYCHOLOGIST"],
    activeRole: "PSYCHOLOGIST",
    isActive: true,
    professionalId: fixture.professionalId,
    councilType: "CRP",
    councilNumber: "06/123456",
    councilActive: true,
  };
}

async function rejection(attempt: Promise<unknown>): Promise<unknown> {
  return attempt.then(
    () => null,
    (error: unknown) => error,
  );
}

describe("getPatientSummary (spec 03, ticket 06)", () => {
  let databases: TestDatabases;
  let clinicA: TestClinic;
  let clinicB: TestClinic;
  let graph: EncounterGraph;
  let doctor: AuthActor;
  let psychologySpecialtyId: string;
  let psychologist: { userId: string; professionalId: string };

  /** A new patient of clinic A with an encounter today assigned to the graph's doctor. */
  async function patientInConsultation(): Promise<{ patientId: string; encounterId: string }> {
    const patientId = await clinicA.fixtures.patient();
    const encounterId = await encounterOf(patientId);
    return { patientId, encounterId };
  }

  function encounterOf(
    patientId: string,
    professionalId = graph.professionalId,
    specialtyId = graph.specialtyId,
  ) {
    return clinicA.fixtures.encounter({
      patientId,
      professionalId,
      specialtyId,
      roomId: graph.roomId,
    });
  }

  async function signedMedicalVisit(patientId: string, primaryCid10Code: string): Promise<string> {
    const encounterId = await encounterOf(patientId);
    const record = await createClinicalRecord(
      clinicA.scope,
      doctor,
      {
        encounterId,
        subjective: "Cefaleia há dois dias.",
        primaryCid10Code,
        specialtyPayload: { specialty: "CLINICA_GERAL", schemaVersion: 2, values: {} },
      },
      CLIENT_META,
    );
    await signClinicalRecord(clinicA.scope, doctor, record.id, CLIENT_META);
    return encounterId;
  }

  async function psychologySession(patientId: string): Promise<void> {
    const encounterId = await encounterOf(
      patientId,
      psychologist.professionalId,
      psychologySpecialtyId,
    );
    await clinicA.fixtures.psychologyRecord({
      psychologistId: psychologist.professionalId,
      patientId,
      encounterId,
    });
  }

  beforeAll(async () => {
    databases = openTestDatabases();
    clinicA = await createTestClinic(databases);
    clinicB = await createTestClinic(databases);
    graph = await clinicA.fixtures.encounterGraph();
    doctor = doctorActor(graph);
    psychologySpecialtyId = await clinicA.fixtures.specialty({ recordDomain: "PSYCHOLOGY" });
    psychologist = await clinicA.fixtures.professional({ councilType: "CRP" });
    // CID-10 is a global catalogue, shared by every clinic.
    await databases.owner
      .insert(cid10Codes)
      .values([
        { code: "G44.2", descriptionPt: "Cefaléia tensional", category: "G44" },
        { code: "I10", descriptionPt: "Hipertensão essencial (primária)", category: "I10" },
      ])
      .onConflictDoNothing({ target: cid10Codes.code });
  });

  afterAll(async () => {
    await databases.end();
  });

  it("shows the doctor the last signed medical consult, not a more recent psychology session", async () => {
    const { patientId, encounterId } = await patientInConsultation();
    await signedMedicalVisit(patientId, "G44.2");
    await psychologySession(patientId);

    const summary = await getPatientSummary(
      clinicA.scope,
      doctor,
      patientId,
      { encounterId },
      CLIENT_META,
    );

    expect(summary.medical?.lastVisit).toMatchObject({
      specialtyName: "Especialidade de Teste",
      professionalName: "Profissional de Teste",
      primaryCid10: { code: "G44.2" },
    });
    expect(summary.medical?.lastVisit?.primaryCid10?.description.length).toBeGreaterThan(0);
    expect(summary.psychology).toBeNull();
    expect(JSON.stringify(summary)).not.toMatch(/psicolog/i);
  });

  it("has no last visit for a patient who only went to Psychology, and never counts the current consult", async () => {
    const { patientId, encounterId } = await patientInConsultation();
    await psychologySession(patientId);

    const summary = await getPatientSummary(
      clinicA.scope,
      doctor,
      patientId,
      { encounterId },
      CLIENT_META,
    );
    expect(summary.medical?.lastVisit).toBeNull();

    const signedToday = await signedMedicalVisit(patientId, "I10");
    const duringThatConsult = await getPatientSummary(
      clinicA.scope,
      doctor,
      patientId,
      { encounterId: signedToday },
      CLIENT_META,
    );
    expect(duringThatConsult.medical?.lastVisit).toBeNull();
  });

  it("lists a medication stopping tomorrow as in use and one stopped yesterday as not", async () => {
    const { patientId, encounterId } = await patientInConsultation();
    const stoppedYesterday = await createPatientMedication(
      clinicA.scope,
      doctor,
      patientId,
      { medicationName: "Amoxicilina 500 mg" },
      CLIENT_META,
    );
    await updatePatientMedication(
      clinicA.scope,
      doctor,
      patientId,
      { id: stoppedYesterday.id, stoppedAt: isoDateShiftedFromToday(-1) },
      CLIENT_META,
    );
    const stopsTomorrow = await createPatientMedication(
      clinicA.scope,
      doctor,
      patientId,
      { medicationName: "Prednisona 20 mg", dosage: "1 comprimido", frequency: "1x ao dia" },
      CLIENT_META,
    );
    await updatePatientMedication(
      clinicA.scope,
      doctor,
      patientId,
      { id: stopsTomorrow.id, stoppedAt: isoDateShiftedFromToday(1) },
      CLIENT_META,
    );

    const summary = await getPatientSummary(
      clinicA.scope,
      doctor,
      patientId,
      { encounterId },
      CLIENT_META,
    );

    expect(summary.medical?.currentMedications).toEqual([
      {
        id: stopsTomorrow.id,
        name: "Prednisona 20 mg",
        dosage: "1 comprimido",
        frequency: "1x ao dia",
        stopsOn: isoDateShiftedFromToday(1),
      },
    ]);
  });

  it("names the code system of each active problem, CIAP-2 included, and carries its notes (review N2, N3)", async () => {
    const { patientId, encounterId } = await patientInConsultation();
    await databases.owner
      .insert(ciap2Codes)
      .values([
        { code: "K86", descriptionPt: "Hipertensão sem complicações", chapter: "K", component: 7 },
      ])
      .onConflictDoNothing({ target: ciap2Codes.code });
    await clinicA.scope.run((tx) =>
      tx.insert(patientConditions).values({
        patientId,
        ciap2Code: "K86",
        description: "Hipertensão sem complicações",
        notes: "Controlada com losartana.",
        recordedBy: graph.professionalId,
      }),
    );

    const summary = await getPatientSummary(
      clinicA.scope,
      doctor,
      patientId,
      { encounterId },
      CLIENT_META,
    );

    expect(summary.medical?.activeProblems).toEqual([
      expect.objectContaining({
        codeSystem: "CIAP2",
        code: "K86",
        description: "Hipertensão sem complicações",
        notes: "Controlada com losartana.",
      }),
    ]);
  });

  it("gathers the visit, active problems and the patient's identity, and audits PATIENT_SUMMARY_VIEWED once", async () => {
    await databases.owner
      .update(appointments)
      .set({ appointmentType: "FOLLOW_UP", notesReception: "Trouxe exames do laboratório." })
      .where(eq(appointments.id, graph.appointmentId));
    await createPatientCondition(
      clinicA.scope,
      doctor,
      graph.patientId,
      { description: "Hipertensão arterial", cid10Code: "I10", clinicalStatus: "ACTIVE" },
      CLIENT_META,
    );

    const summary = await getPatientSummary(
      clinicA.scope,
      doctor,
      graph.patientId,
      { encounterId: graph.encounterId },
      CLIENT_META,
    );

    expect(summary.patient).toMatchObject({
      id: graph.patientId,
      displayName: "Paciente de Teste",
      biologicalSex: "FEMALE",
    });
    expect(summary.patient.ageLabel).toMatch(/^\d+ anos$/);
    expect(summary.visit).toEqual({
      appointmentType: "FOLLOW_UP",
      receptionNote: "Trouxe exames do laboratório.",
      triage: null,
    });
    expect(summary.medical?.activeProblems).toEqual([
      expect.objectContaining({
        codeSystem: "CID10",
        code: "I10",
        description: "Hipertensão arterial",
        notes: null,
      }),
    ]);
    expect(summary.medical?.pendingResults).toEqual({
      awaitingResult: 0,
      awaitingReview: 0,
      recent: [],
    });

    const audits = await databases.owner
      .select({ actorId: auditLogs.actorId, metadata: auditLogs.metadata })
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.patientId, graph.patientId),
          eq(auditLogs.action, "PATIENT_SUMMARY_VIEWED"),
        ),
      );
    expect(audits).toEqual([
      {
        actorId: doctor.userId,
        metadata: { accessBasis: "ASSIGNED_ENCOUNTER", variant: "MEDICAL" },
      },
    ]);
  });

  it("reports a walk-in visit without an appointment as WALK_IN", async () => {
    const { patientId, encounterId } = await patientInConsultation();

    const summary = await getPatientSummary(
      clinicA.scope,
      doctor,
      patientId,
      { encounterId },
      CLIENT_META,
    );

    expect(summary.visit).toEqual({
      appointmentType: "WALK_IN",
      receptionNote: null,
      triage: null,
    });
  });

  it("gives a psychologist only the date of her own last session, never the medical branch", async () => {
    const { patientId } = await patientInConsultation();
    await signedMedicalVisit(patientId, "G44.2");
    await psychologySession(patientId);
    const currentSession = await encounterOf(
      patientId,
      psychologist.professionalId,
      psychologySpecialtyId,
    );

    const summary = await getPatientSummary(
      clinicA.scope,
      psychologistActor(psychologist),
      patientId,
      { encounterId: currentSession },
      CLIENT_META,
    );

    expect(summary.medical).toBeNull();
    expect(summary.psychology?.lastOwnSessionDate).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it("refuses a secretary with 403", async () => {
    const secretary = secretaryActor(await clinicA.fixtures.user({ roles: ["SECRETARY"] }));

    const error = await rejection(
      getPatientSummary(clinicA.scope, secretary, graph.patientId, {}, CLIENT_META),
    );

    expect(error).toMatchObject({ statusCode: 403 });
  });

  it("asks for a reason (403 CHART_ACCESS_REASON_REQUIRED) when the doctor has no encounter with the patient today", async () => {
    const patientId = await clinicA.fixtures.patient();

    const error = await rejection(
      getPatientSummary(clinicA.scope, doctor, patientId, {}, CLIENT_META),
    );

    expect(error).toBeInstanceOf(ChartAccessReasonRequiredError);
    expect(error).toMatchObject({ statusCode: 403, code: "CHART_ACCESS_REASON_REQUIRED" });
  });

  it("answers 404 for the summary of a clinic A patient asked from clinic B", async () => {
    const doctorOfB = doctorActor(await clinicB.fixtures.encounterGraph());

    const error = await rejection(
      getPatientSummary(clinicB.scope, doctorOfB, graph.patientId, {}, CLIENT_META),
    );

    expect(error).toBeInstanceOf(PatientNotFoundError);
  });

  it("answers 404 for an encounter of another patient", async () => {
    const error = await rejection(
      getPatientSummary(
        clinicA.scope,
        doctor,
        graph.patientId,
        { encounterId: generateUuidV7() },
        CLIENT_META,
      ),
    );

    expect(error).toMatchObject({ statusCode: 404 });
  });
});
