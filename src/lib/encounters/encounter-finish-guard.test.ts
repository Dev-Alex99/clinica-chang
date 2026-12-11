import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type { AppDatabase } from "@/db";
import * as schema from "@/db/schema";
import { encounters, patients, professionals, rooms, specialties, users } from "@/db/schema";
import { createTenantScope, LEGACY_CLINIC_ID } from "@/db/tenant-scope";
import { generateUuidV7 } from "@/db/uuid";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { createPsychologyRecord, signPsychologyRecord } from "@/lib/psychology/psychology-service";
import { signMinimalClinicalRecord } from "@/test/clinical-record-fixtures";
import { mapEncounterRouteError, transitionEncounter } from "./encounter-service";
import { clinicSessionOptions, legacyClinicScope } from "@/test/test-clinic";

const CLIENT_META: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-encounter-finish-guard",
};

const DUMMY_HASH =
  "scrypt$N=16384,r=8,p=1$00112233445566778899aabbccddeeff$00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";

const NOT_SIGNED_MESSAGE = "Assine o prontuário antes de finalizar o atendimento.";

describe("finishing an encounter requires a signed prontuário (clinica_chang_test)", () => {
  let ownerPool: Pool;
  let ownerDb: AppDatabase;
  // Services run as the least-privilege role so psychology Row-Level Security applies.
  let appPool: Pool;
  let db: AppDatabase;

  const runSuffix = generateUuidV7().replace(/-/g, "").slice(-10);
  const secretaryUserId = generateUuidV7();
  const doctorUserId = generateUuidV7();
  const psychologistUserId = generateUuidV7();
  const doctorProfId = generateUuidV7();
  const psychologistProfId = generateUuidV7();
  const medicalSpecialtyId = generateUuidV7();
  const psychologySpecialtyId = generateUuidV7();
  const roomId = generateUuidV7();
  const patientId = generateUuidV7();

  const secretaryActor: AuthActor = {
    userId: secretaryUserId,
    roles: ["SECRETARY"],
    isActive: true,
    professionalId: null,
    councilType: null,
    councilNumber: null,
  };
  const doctorActor: AuthActor = {
    userId: doctorUserId,
    roles: ["DOCTOR"],
    activeRole: "DOCTOR",
    isActive: true,
    professionalId: doctorProfId,
    councilType: "CRM",
    councilNumber: `FG${runSuffix.slice(0, 8)}`,
    councilActive: true,
  };
  const psychologistActor: AuthActor = {
    userId: psychologistUserId,
    roles: ["PSYCHOLOGIST"],
    activeRole: "PSYCHOLOGIST",
    isActive: true,
    professionalId: psychologistProfId,
    councilType: "CRP",
    councilNumber: `03/${runSuffix.slice(0, 6)}F`,
    councilActive: true,
  };

  let queueSequence = 0;

  /** Inserts an encounter already IN_PROGRESS, as after "Chamar" and "Iniciar". */
  async function inProgressEncounter(domain: "MEDICAL" | "PSYCHOLOGY"): Promise<string> {
    const id = generateUuidV7();
    queueSequence += 1;
    await ownerDb.insert(encounters).values({
      id,
      patientId,
      professionalId: domain === "MEDICAL" ? doctorProfId : psychologistProfId,
      specialtyId: domain === "MEDICAL" ? medicalSpecialtyId : psychologySpecialtyId,
      roomId,
      queueNumber: `F${String(queueSequence).padStart(3, "0")}`,
      status: "IN_PROGRESS",
      checkedInBy: secretaryUserId,
    });
    return id;
  }

  async function finish(actor: AuthActor, encounterId: string) {
    return transitionEncounter(
      legacyClinicScope(db),
      actor,
      encounterId,
      { targetStatus: "FINISHED", version: 1 },
      CLIENT_META,
    );
  }

  async function createPsychologyDraft(encounterId: string): Promise<string> {
    // The fixtures above default to clinic nº 1, so the psychology service works in its scope.
    const record = await createPsychologyRecord(
      createTenantScope(LEGACY_CLINIC_ID, db),
      psychologistActor,
      patientId,
      {
        encounterId,
        content: {
          schemaVersion: 1,
          demandOrComplaint: "Ansiedade antes de provas.",
          sessionEvolution: "Sessão de acolhimento.",
        },
      },
      CLIENT_META,
    );
    return record.id;
  }

  /** Asserts the HTTP contract the queue and the workspace rely on. */
  async function expectNotSignedConflict(promise: Promise<unknown>): Promise<void> {
    const error = await promise.then(
      () => null,
      (reason: unknown) => reason,
    );
    const response = mapEncounterRouteError(error);
    expect(response?.status).toBe(409);
    expect(await response?.json()).toMatchObject({
      code: "ENCOUNTER_RECORD_NOT_SIGNED",
      detail: NOT_SIGNED_MESSAGE,
    });
  }

  beforeAll(async () => {
    const connectionString = inject("testDatabaseUrl");
    ownerPool = new Pool({ connectionString, options: clinicSessionOptions(LEGACY_CLINIC_ID) });
    ownerDb = drizzle(ownerPool, { schema });
    appPool = new Pool({ connectionString, options: "-c role=clinica_chang_app" });
    db = drizzle(appPool, { schema });

    await ownerDb.insert(users).values([
      {
        id: secretaryUserId,
        email: `fg.sec.${runSuffix}@clinicachang.local`,
        passwordHash: DUMMY_HASH,
        fullName: "Rita Recepção",
      },
      {
        id: doctorUserId,
        email: `fg.doc.${runSuffix}@clinicachang.local`,
        passwordHash: DUMMY_HASH,
        fullName: "Dr. Paulo Fechamento",
      },
      {
        id: psychologistUserId,
        email: `fg.psi.${runSuffix}@clinicachang.local`,
        passwordHash: DUMMY_HASH,
        fullName: "Dra. Helena Fechamento",
      },
    ]);
    await ownerDb.insert(rooms).values({
      id: roomId,
      code: `FG-${runSuffix.slice(0, 6)}`,
      namePt: `Consultório Fechamento ${runSuffix}`,
      roomType: "GENERAL",
    });
    await ownerDb.insert(specialties).values([
      {
        id: medicalSpecialtyId,
        code: `FG_CG_${runSuffix}`,
        namePt: `Clínica Geral Fechamento ${runSuffix}`,
        recordDomain: "MEDICAL",
        payloadSchemaKey: "general_medicine_v1",
      },
      {
        id: psychologySpecialtyId,
        code: `FG_PSI_${runSuffix}`,
        namePt: `Psicologia Fechamento ${runSuffix}`,
        recordDomain: "PSYCHOLOGY",
        payloadSchemaKey: "psychology_v1",
        defaultDurationMin: 50,
      },
    ]);
    await ownerDb.insert(professionals).values([
      {
        id: doctorProfId,
        userId: doctorUserId,
        councilType: "CRM",
        councilNumber: `FG${runSuffix.slice(0, 8)}`,
        councilUf: "BA",
        cboCode: "225125",
        signatureTitlePt: "Médico Clínico — CRM-BA",
      },
      {
        id: psychologistProfId,
        userId: psychologistUserId,
        councilType: "CRP",
        councilNumber: `03/${runSuffix.slice(0, 6)}F`,
        councilUf: "BA",
        cboCode: "2515-10",
        signatureTitlePt: "Psicóloga Clínica — CRP-03",
      },
    ]);
    await ownerDb.insert(patients).values({
      id: patientId,
      fullName: `Paciente Fechamento ${runSuffix}`,
      birthDate: "1985-02-11",
      biologicalSex: "FEMALE",
      phone: "71944443333",
      createdBy: secretaryUserId,
    });
  });

  afterAll(async () => {
    await appPool.end();
    await ownerPool.end();
  });

  it("refuses to finish a medical encounter whose prontuário is not signed", async () => {
    const encounterId = await inProgressEncounter("MEDICAL");

    await expectNotSignedConflict(finish(doctorActor, encounterId));
  });

  it("finishes a medical encounter once its prontuário is signed", async () => {
    const encounterId = await inProgressEncounter("MEDICAL");
    await signMinimalClinicalRecord(legacyClinicScope(db), doctorActor, encounterId);

    const finished = await finish(secretaryActor, encounterId);

    expect(finished.status).toBe("FINISHED");
    expect(finished.finishedAt).not.toBeNull();
  });

  it("refuses to finish a psychology encounter whose record is only a draft", async () => {
    const encounterId = await inProgressEncounter("PSYCHOLOGY");
    await createPsychologyDraft(encounterId);

    await expectNotSignedConflict(finish(psychologistActor, encounterId));
  });

  it("finishes a psychology encounter once its record is signed", async () => {
    const encounterId = await inProgressEncounter("PSYCHOLOGY");
    const recordId = await createPsychologyDraft(encounterId);
    await signPsychologyRecord(
      createTenantScope(LEGACY_CLINIC_ID, db),
      psychologistActor,
      recordId,
      CLIENT_META,
    );

    const finished = await finish(psychologistActor, encounterId);

    expect(finished.status).toBe("FINISHED");
  });

  it("finishes a psychology encounter on a single pooled connection: the check never waits for a second one", async () => {
    const encounterId = await inProgressEncounter("PSYCHOLOGY");
    const recordId = await createPsychologyDraft(encounterId);
    await signPsychologyRecord(
      createTenantScope(LEGACY_CLINIC_ID, db),
      psychologistActor,
      recordId,
      CLIENT_META,
    );
    const singlePool = new Pool({
      connectionString: inject("testDatabaseUrl"),
      options: "-c role=clinica_chang_app",
      max: 1,
      connectionTimeoutMillis: 2_000,
    });

    try {
      const finished = await transitionEncounter(
        legacyClinicScope(drizzle(singlePool, { schema })),
        psychologistActor,
        encounterId,
        { targetStatus: "FINISHED", version: 1 },
        CLIENT_META,
      );

      expect(finished.status).toBe("FINISHED");
    } finally {
      await singlePool.end();
    }
  });
});
