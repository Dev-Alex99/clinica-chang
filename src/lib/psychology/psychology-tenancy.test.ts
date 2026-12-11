import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auditLogs, psychologyRecordAddendums, psychologyRecords } from "@/db/schema";
import { AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { PatientNotFoundError } from "@/lib/patients/patient-service";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { TestClinic, TestDatabases } from "@/test/test-clinic";
import {
  addPsychologyAddendum,
  createPsychologyRecord,
  getPsychologyRecordById,
  listPatientPsychologyRecords,
  PsychologyEncounterNotFoundError,
  PsychologyRecordNotFoundError,
  signPsychologyRecord,
  updatePsychologyRecord,
} from "./psychology-service";

const CLIENT_META: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-psychology-tenancy",
};

function psychologistActor(userId: string, professionalId: string): AuthActor {
  return {
    userId,
    roles: ["PSYCHOLOGIST"],
    activeRole: "PSYCHOLOGIST",
    isActive: true,
    professionalId,
    councilType: "CRP",
    councilNumber: "03/TESTE",
    councilActive: true,
  };
}

interface PsychologySite {
  readonly clinic: TestClinic;
  readonly patientId: string;
  /** Encounters assigned to the shared psychologist's profile in this clinic. */
  newEncounter(): Promise<string>;
}

async function psychologySite(clinic: TestClinic, psychologistId: string): Promise<PsychologySite> {
  const specialtyId = await clinic.fixtures.specialty({ recordDomain: "PSYCHOLOGY" });
  const roomId = await clinic.fixtures.room();
  const patientId = await clinic.fixtures.patient();
  return {
    clinic,
    patientId,
    newEncounter: () =>
      clinic.fixtures.encounter({ patientId, professionalId: psychologistId, specialtyId, roomId }),
  };
}

const SESSION_CONTENT = {
  schemaVersion: 1,
  demandOrComplaint: "Queixa confidencial.",
  sessionEvolution: "Evolução confidencial.",
} as const;

describe("psychology records of a psychologist who works in two clinics (clinic AND owner RLS)", () => {
  let databases: TestDatabases;
  let siteA: PsychologySite;
  let siteB: PsychologySite;
  let actorInA: AuthActor;
  let actorInB: AuthActor;
  let profileInA: string;
  let profileInB: string;

  beforeAll(async () => {
    databases = openTestDatabases();
    const clinicA = await createTestClinic(databases);
    const clinicB = await createTestClinic(databases);
    const psychologist = await clinicA.fixtures.professional({ councilType: "CRP" });
    profileInA = psychologist.professionalId;
    const memberProfile = await clinicB.fixtures.member(psychologist.userId, {
      roles: ["PSYCHOLOGIST"],
      councilType: "CRP",
    });
    if (memberProfile === null) {
      throw new Error("Expected a CRP profile in clinic B");
    }
    profileInB = memberProfile;
    actorInA = psychologistActor(psychologist.userId, profileInA);
    actorInB = psychologistActor(psychologist.userId, profileInB);
    siteA = await psychologySite(clinicA, profileInA);
    siteB = await psychologySite(clinicB, profileInB);
  });

  afterAll(async () => {
    await databases.end();
  });

  async function draftIn(site: PsychologySite, actor: AuthActor): Promise<string> {
    const created = await createPsychologyRecord(
      site.clinic.scope,
      actor,
      site.patientId,
      { encounterId: await site.newEncounter(), content: SESSION_CONTENT },
      CLIENT_META,
    );
    return created.id;
  }

  it("shows each clinic only its own records, and the other clinic's ids as not found", async () => {
    const recordA = await draftIn(siteA, actorInA);
    const recordB = await draftIn(siteB, actorInB);

    const listedInA = await listPatientPsychologyRecords(
      siteA.clinic.scope,
      actorInA,
      siteA.patientId,
      CLIENT_META,
    );
    expect(listedInA.map((record) => record.id)).toEqual([recordA]);
    const listedInB = await listPatientPsychologyRecords(
      siteB.clinic.scope,
      actorInB,
      siteB.patientId,
      CLIENT_META,
    );
    expect(listedInB.map((record) => record.id)).toEqual([recordB]);
    await expect(
      listPatientPsychologyRecords(siteB.clinic.scope, actorInB, siteA.patientId, CLIENT_META),
    ).rejects.toBeInstanceOf(PatientNotFoundError);

    await expect(
      getPsychologyRecordById(siteB.clinic.scope, actorInB, recordA, CLIENT_META),
    ).rejects.toBeInstanceOf(PsychologyRecordNotFoundError);
    await expect(
      getPsychologyRecordById(siteA.clinic.scope, actorInA, recordB, CLIENT_META),
    ).rejects.toBeInstanceOf(PsychologyRecordNotFoundError);
  });

  it("refuses writes on another clinic's record as not found, changes nothing and audits no denial", async () => {
    const recordA = await draftIn(siteA, actorInA);
    const scopeB = siteB.clinic.scope;

    await expect(
      updatePsychologyRecord(
        scopeB,
        actorInB,
        recordA,
        { multidisciplinarySummary: "De outra clínica" },
        CLIENT_META,
      ),
    ).rejects.toBeInstanceOf(PsychologyRecordNotFoundError);
    await expect(
      signPsychologyRecord(scopeB, actorInB, recordA, CLIENT_META),
    ).rejects.toBeInstanceOf(PsychologyRecordNotFoundError);
    await expect(
      addPsychologyAddendum(
        scopeB,
        actorInB,
        recordA,
        { content: "Adendo de outra clínica" },
        CLIENT_META,
      ),
    ).rejects.toBeInstanceOf(PsychologyRecordNotFoundError);
    await expect(
      createPsychologyRecord(
        scopeB,
        actorInB,
        siteA.patientId,
        { encounterId: await siteA.newEncounter(), content: SESSION_CONTENT },
        CLIENT_META,
      ),
    ).rejects.toBeInstanceOf(PsychologyEncounterNotFoundError);

    const unchanged = await getPsychologyRecordById(
      siteA.clinic.scope,
      actorInA,
      recordA,
      CLIENT_META,
    );
    expect(unchanged.status).toBe("DRAFT");
    expect(unchanged.multidisciplinarySummary).toBeNull();
    expect(unchanged.addendums).toHaveLength(0);

    const denials = await databases.owner
      .select({ id: auditLogs.id })
      .from(auditLogs)
      .where(and(eq(auditLogs.action, "ACCESS_DENIED"), eq(auditLogs.resourceId, recordA)));
    expect(denials).toHaveLength(0);
  });

  it("hides clinic A's rows from the app role scoped to clinic B even with the owning psychologist's id", async () => {
    const recordA = await draftIn(siteA, actorInA);
    await signPsychologyRecord(siteA.clinic.scope, actorInA, recordA, CLIENT_META);
    await addPsychologyAddendum(
      siteA.clinic.scope,
      actorInA,
      recordA,
      { content: "Adendo" },
      CLIENT_META,
    );

    async function visibleRows(clinicId: string, psychologistId: string): Promise<number> {
      return databases.app.transaction(async (tx) => {
        await tx.execute(sql`SELECT set_config('app.clinic_id', ${clinicId}, true)`);
        await tx.execute(sql`SELECT set_config('app.psychologist_id', ${psychologistId}, true)`);
        const records = await tx
          .select({ id: psychologyRecords.id })
          .from(psychologyRecords)
          .where(eq(psychologyRecords.id, recordA));
        const addendums = await tx
          .select({ id: psychologyRecordAddendums.id })
          .from(psychologyRecordAddendums)
          .where(eq(psychologyRecordAddendums.psychologyRecordId, recordA));
        return records.length + addendums.length;
      });
    }

    expect(await visibleRows(siteA.clinic.clinicId, profileInA)).toBe(2);
    expect(await visibleRows(siteB.clinic.clinicId, profileInA)).toBe(0);
    expect(await visibleRows(siteB.clinic.clinicId, profileInB)).toBe(0);
  });

  it("still answers 403 to another psychologist of the same clinic and keeps the ACCESS_DENIED audit", async () => {
    const recordA = await draftIn(siteA, actorInA);
    const colleague = await siteA.clinic.fixtures.professional({ councilType: "CRP" });
    const colleagueActor = psychologistActor(colleague.userId, colleague.professionalId);
    const isForbidden = (error: unknown): boolean =>
      error instanceof AuthorizationError && error.statusCode === 403;

    await expect(
      getPsychologyRecordById(siteA.clinic.scope, colleagueActor, recordA, CLIENT_META),
    ).rejects.toSatisfy(isForbidden);
    await expect(
      updatePsychologyRecord(
        siteA.clinic.scope,
        colleagueActor,
        recordA,
        { multidisciplinarySummary: "x" },
        CLIENT_META,
      ),
    ).rejects.toSatisfy(isForbidden);

    const denials = await databases.owner
      .select({ clinicId: auditLogs.clinicId, actorId: auditLogs.actorId })
      .from(auditLogs)
      .where(and(eq(auditLogs.action, "ACCESS_DENIED"), eq(auditLogs.resourceId, recordA)));
    expect(denials).toHaveLength(2);
    for (const denial of denials) {
      expect(denial).toEqual({ clinicId: siteA.clinic.clinicId, actorId: colleague.userId });
    }
  });

  it("keeps the clinic's doctors out of psychology content", async () => {
    const recordA = await draftIn(siteA, actorInA);
    const doctor = await siteA.clinic.fixtures.professional({ councilType: "CRM" });
    const doctorActor: AuthActor = {
      userId: doctor.userId,
      roles: ["DOCTOR"],
      activeRole: "DOCTOR",
      isActive: true,
      professionalId: doctor.professionalId,
      councilType: "CRM",
      councilNumber: "BA-TESTE",
      councilActive: true,
    };
    const isForbidden = (error: unknown): boolean =>
      error instanceof AuthorizationError && error.statusCode === 403;

    await expect(
      listPatientPsychologyRecords(siteA.clinic.scope, doctorActor, siteA.patientId, CLIENT_META),
    ).rejects.toSatisfy(isForbidden);
    await expect(
      getPsychologyRecordById(siteA.clinic.scope, doctorActor, recordA, CLIENT_META),
    ).rejects.toSatisfy(isForbidden);
  });
});
