import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ZodError } from "zod";
import { auditLogs, chartAccessGrants } from "@/db/schema";
import { AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { PatientNotFoundError } from "@/lib/patients/patient-service";
import {
  createPsychologyRecord,
  listPatientPsychologyRecords,
} from "@/lib/psychology/psychology-service";
import { searchPatients } from "@/lib/patients/patient-service";
import {
  adminActor,
  adminDoctorActor,
  doctorActor,
  psychologistActor,
  secretaryActor,
} from "@/test/test-actors";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { EncounterGraph, TestClinic, TestDatabases } from "@/test/test-clinic";
import { ChartAccessReasonRequiredError } from "./chart-access";
import { getChartAccessStatus, grantChartAccess } from "./chart-access-service";
import { listClinicalRecords } from "./clinical-service";
import { listExamOrders } from "./exam-orders-service";
import { getPatientSummary } from "./patient-summary-service";

const CLIENT_META: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-chart-access",
};
const ONE_DAY_MS = 86_400_000;

async function rejection(attempt: Promise<unknown>): Promise<unknown> {
  return attempt.then(
    () => null,
    (error: unknown) => error,
  );
}

describe("chart access outside an assigned encounter (spec 03, ticket 09)", () => {
  let databases: TestDatabases;
  let clinicA: TestClinic;
  let clinicB: TestClinic;
  let graph: EncounterGraph;
  let doctor: AuthActor;

  async function auditMetadata(patientId: string, action: string): Promise<unknown[]> {
    const rows = await databases.owner
      .select({ metadata: auditLogs.metadata })
      .from(auditLogs)
      .where(and(eq(auditLogs.patientId, patientId), eq(auditLogs.action, action)));
    return rows.map((row) => row.metadata);
  }

  beforeAll(async () => {
    databases = openTestDatabases();
    clinicA = await createTestClinic(databases);
    clinicB = await createTestClinic(databases);
    graph = await clinicA.fixtures.encounterGraph();
    doctor = doctorActor(graph);
  });

  afterAll(async () => {
    await databases.end();
  });

  it("asks a doctor without an encounter today for a reason on the summary, the record list and the exam orders", async () => {
    const patientId = await clinicA.fixtures.patient();

    for (const attempt of [
      () => getPatientSummary(clinicA.scope, doctor, patientId, {}, CLIENT_META),
      () => listClinicalRecords(clinicA.scope, doctor, { patientId }, CLIENT_META),
      () => listExamOrders(clinicA.scope, doctor, { patientId }, CLIENT_META),
    ]) {
      const error = await rejection(attempt());
      expect(error).toBeInstanceOf(ChartAccessReasonRequiredError);
      expect(error).toMatchObject({ statusCode: 403, code: "CHART_ACCESS_REASON_REQUIRED" });
    }
  });

  it("opens the chart with a reason, audits the grant with its code only and every later read with the grant id", async () => {
    const patientId = await clinicA.fixtures.patient();

    const grant = await grantChartAccess(
      clinicA.scope,
      doctor,
      { patientId, reasonCode: "PATIENT_REQUEST", reasonNote: "Pediu relatório para o INSS." },
      CLIENT_META,
    );

    const summary = await getPatientSummary(clinicA.scope, doctor, patientId, {}, CLIENT_META);
    const records = await listClinicalRecords(clinicA.scope, doctor, { patientId }, CLIENT_META);
    const orders = await listExamOrders(clinicA.scope, doctor, { patientId }, CLIENT_META);

    expect(summary.patient.id).toBe(patientId);
    expect(records).toEqual([]);
    expect(orders).toEqual([]);
    expect(grant.expiresAt.getTime()).toBeGreaterThan(Date.now());
    expect(await auditMetadata(patientId, "CHART_ACCESS_GRANTED")).toEqual([
      { reasonCode: "PATIENT_REQUEST" },
    ]);
    for (const action of [
      "PATIENT_SUMMARY_VIEWED",
      "CLINICAL_RECORD_VIEWED",
      "EXAM_ORDERS_VIEWED",
    ]) {
      expect(await auditMetadata(patientId, action)).toEqual([
        expect.objectContaining({ accessBasis: "GRANT", grantId: grant.grantId }),
      ]);
    }
  });

  it("lets a grant lapse at the end of the clinic day: yesterday's reason no longer opens the chart", async () => {
    const patientId = await clinicA.fixtures.patient();
    await grantChartAccess(
      clinicA.scope,
      doctor,
      { patientId, reasonCode: "CONTINUITY_OF_CARE" },
      CLIENT_META,
      new Date(Date.now() - ONE_DAY_MS),
    );

    const error = await rejection(
      getPatientSummary(clinicA.scope, doctor, patientId, {}, CLIENT_META),
    );

    expect(error).toMatchObject({ statusCode: 403, code: "CHART_ACCESS_REASON_REQUIRED" });
  });

  it("refuses OTHER without a note, and a note over 200 characters, as invalid (422)", async () => {
    const patientId = await clinicA.fixtures.patient();

    const withoutNote = await rejection(
      grantChartAccess(
        clinicA.scope,
        doctor,
        { patientId, reasonCode: "OTHER", reasonNote: "   " },
        CLIENT_META,
      ),
    );
    const longNote = await rejection(
      grantChartAccess(
        clinicA.scope,
        doctor,
        { patientId, reasonCode: "CARE_COORDINATION", reasonNote: "x".repeat(201) },
        CLIENT_META,
      ),
    );

    expect(withoutNote).toBeInstanceOf(ZodError);
    expect(longNote).toBeInstanceOf(ZodError);
    expect(await auditMetadata(patientId, "CHART_ACCESS_GRANTED")).toEqual([]);
  });

  it("gives a secretary or an ADMIN no way into the chart (403, not a reason prompt)", async () => {
    const secretary = secretaryActor(await clinicA.fixtures.user({ roles: ["SECRETARY"] }));
    const admin = adminActor(await clinicA.fixtures.user({ roles: ["ADMIN"] }));

    for (const actor of [secretary, admin]) {
      const grant = await rejection(
        grantChartAccess(
          clinicA.scope,
          actor,
          { patientId: graph.patientId, reasonCode: "CONTINUITY_OF_CARE" },
          CLIENT_META,
        ),
      );
      const summary = await rejection(
        getPatientSummary(clinicA.scope, actor, graph.patientId, {}, CLIENT_META),
      );
      expect(grant).toBeInstanceOf(AuthorizationError);
      expect(summary).toBeInstanceOf(AuthorizationError);
    }
  });

  it("keeps grants inside their clinic: A's grant does not open B, and A's patient is 404 from B", async () => {
    const patientOfA = await clinicA.fixtures.patient();
    const patientOfB = await clinicB.fixtures.patient();
    const professionalInB = await clinicB.fixtures.member(doctor.userId, {
      roles: ["DOCTOR"],
      councilType: "CRM",
    });
    const doctorInB = doctorActor({ userId: doctor.userId, professionalId: professionalInB ?? "" });
    await grantChartAccess(
      clinicA.scope,
      doctor,
      { patientId: patientOfA, reasonCode: "CONTINUITY_OF_CARE" },
      CLIENT_META,
    );

    expect(
      await rejection(getPatientSummary(clinicB.scope, doctorInB, patientOfB, {}, CLIENT_META)),
    ).toBeInstanceOf(ChartAccessReasonRequiredError);
    expect(
      await rejection(getPatientSummary(clinicB.scope, doctorInB, patientOfA, {}, CLIENT_META)),
    ).toBeInstanceOf(PatientNotFoundError);
    expect(
      await rejection(
        grantChartAccess(
          clinicB.scope,
          doctorInB,
          { patientId: patientOfA, reasonCode: "CONTINUITY_OF_CARE" },
          CLIENT_META,
        ),
      ),
    ).toBeInstanceOf(PatientNotFoundError);
    expect(
      await rejection(
        listClinicalRecords(clinicB.scope, doctorInB, { patientId: patientOfA }, CLIENT_META),
      ),
    ).toBeInstanceOf(PatientNotFoundError);
  });

  it("gives a psychologist with a grant only her own sessions, never another psychologist's", async () => {
    const psychologySpecialtyId = await clinicA.fixtures.specialty({ recordDomain: "PSYCHOLOGY" });
    const first = await clinicA.fixtures.professional({ councilType: "CRP" });
    const second = await clinicA.fixtures.professional({ councilType: "CRP" });
    const patientId = await clinicA.fixtures.patient();
    const encounterId = await clinicA.fixtures.encounter({
      patientId,
      professionalId: first.professionalId,
      specialtyId: psychologySpecialtyId,
      roomId: graph.roomId,
    });
    const firstRecord = await createPsychologyRecord(
      clinicA.scope,
      psychologistActor(first),
      patientId,
      {
        encounterId,
        content: {
          schemaVersion: 1,
          demandOrComplaint: "Queixa sigilosa.",
          sessionEvolution: "Evolução sigilosa.",
        },
      },
      CLIENT_META,
    );
    const secondActor = psychologistActor(second);

    const withoutGrant = await rejection(
      listPatientPsychologyRecords(clinicA.scope, secondActor, patientId, CLIENT_META),
    );
    await grantChartAccess(
      clinicA.scope,
      secondActor,
      { patientId, reasonCode: "CARE_COORDINATION" },
      CLIENT_META,
    );
    const secondSees = await listPatientPsychologyRecords(
      clinicA.scope,
      secondActor,
      patientId,
      CLIENT_META,
    );
    const firstSees = await listPatientPsychologyRecords(
      clinicA.scope,
      psychologistActor(first),
      patientId,
      CLIENT_META,
    );

    expect(withoutGrant).toBeInstanceOf(ChartAccessReasonRequiredError);
    expect(secondSees).toEqual([]);
    expect(firstSees.map((record) => record.id)).toEqual([firstRecord.id]);
  });

  it("tells the search palette where a clinician lands: the workspace with an encounter today, else the read-only chart", async () => {
    const patientId = await clinicA.fixtures.patient();

    expect(await getChartAccessStatus(clinicA.scope, doctor, graph.patientId)).toEqual({
      basis: "ASSIGNED_ENCOUNTER",
      encounterId: graph.encounterId,
    });
    expect(await getChartAccessStatus(clinicA.scope, doctor, patientId)).toEqual({ basis: "NONE" });
    expect(
      await rejection(
        getChartAccessStatus(
          clinicB.scope,
          doctorActor(await clinicB.fixtures.encounterGraph()),
          patientId,
        ),
      ),
    ).toBeInstanceOf(PatientNotFoundError);
  });

  it("never shows psychology content in the search or the chart opened by reason, for DOCTOR, ADMIN+DOCTOR, SECRETARY or ADMIN", async () => {
    const psychologySpecialtyId = await clinicA.fixtures.specialty({ recordDomain: "PSYCHOLOGY" });
    const psychologist = await clinicA.fixtures.professional({ councilType: "CRP" });
    const patientId = await clinicA.fixtures.patient();
    const encounterId = await clinicA.fixtures.encounter({
      patientId,
      professionalId: psychologist.professionalId,
      specialtyId: psychologySpecialtyId,
      roomId: graph.roomId,
    });
    const session = await createPsychologyRecord(
      clinicA.scope,
      psychologistActor(psychologist),
      patientId,
      {
        encounterId,
        content: {
          schemaVersion: 1,
          demandOrComplaint: "SEGREDO-D13 queixa.",
          sessionEvolution: "SEGREDO-D13 evolução.",
        },
      },
      CLIENT_META,
    );
    const forbidden = [session.id, encounterId, psychologist.professionalId, "SEGREDO-D13"];
    const roles: readonly {
      readonly name: string;
      readonly actor: AuthActor;
      readonly clinician: boolean;
    }[] = [
      {
        name: "DOCTOR",
        actor: doctorActor(await clinicA.fixtures.professional({ councilType: "CRM" })),
        clinician: true,
      },
      {
        name: "ADMIN+DOCTOR",
        actor: adminDoctorActor(await clinicA.fixtures.professional({ councilType: "CRM" })),
        clinician: true,
      },
      {
        name: "SECRETARY",
        actor: secretaryActor(await clinicA.fixtures.user({ roles: ["SECRETARY"] })),
        clinician: false,
      },
      {
        name: "ADMIN",
        actor: adminActor(await clinicA.fixtures.user({ roles: ["ADMIN"] })),
        clinician: false,
      },
    ];

    for (const { name, actor, clinician } of roles) {
      const seen: unknown[] = [
        await searchPatients(clinicA.scope, actor, { q: "Paciente" }, CLIENT_META),
      ];
      if (clinician) {
        await grantChartAccess(
          clinicA.scope,
          actor,
          { patientId, reasonCode: "CARE_COORDINATION" },
          CLIENT_META,
        );
        const summary = await getPatientSummary(clinicA.scope, actor, patientId, {}, CLIENT_META);
        expect(summary.psychology, name).toBeNull();
        seen.push(summary);
        seen.push(await listClinicalRecords(clinicA.scope, actor, { patientId }, CLIENT_META));
        seen.push(await listExamOrders(clinicA.scope, actor, { patientId }, CLIENT_META));
      } else {
        expect(
          await rejection(getPatientSummary(clinicA.scope, actor, patientId, {}, CLIENT_META)),
          name,
        ).toBeInstanceOf(AuthorizationError);
      }
      const serialized = JSON.stringify(seen);
      for (const marker of forbidden) {
        expect(serialized, `${name} saw ${marker}`).not.toContain(marker);
      }
      expect(serialized, name).not.toMatch(/psicolog/i);
    }
  });

  it("keeps grants append-only for the app role", async () => {
    const patientId = await clinicA.fixtures.patient();
    const grant = await grantChartAccess(
      clinicA.scope,
      doctor,
      { patientId, reasonCode: "EXAM_RESULT_REVIEW" },
      CLIENT_META,
    );

    const update = await rejection(
      clinicA.scope.run((tx) =>
        tx
          .update(chartAccessGrants)
          .set({ expiresAt: new Date(Date.now() + 30 * ONE_DAY_MS) })
          .where(eq(chartAccessGrants.id, grant.grantId)),
      ),
    );

    expect(update).toBeInstanceOf(Error);
  });
});
