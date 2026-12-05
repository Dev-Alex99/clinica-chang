import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { and, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AppDatabase } from "@/db";
import * as schema from "@/db/schema";
import {
  auditLogs,
  encounters,
  patients,
  professionals,
  psychologyRecordAddendums,
  psychologyRecords,
  rooms,
  specialties,
  users,
} from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import { AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import {
  addPsychologyAddendum,
  createPsychologyRecord,
  getPsychologyRecordById,
  listPatientPsychologyRecords,
  PsychologyRecordConflictError,
  PsychologyRecordImmutableError,
  signPsychologyRecord,
  updatePsychologyRecord,
} from "./psychology-service";

function readLocalEnvFile(): Record<string, string> {
  const envPath = resolve(process.cwd(), ".env");
  if (!existsSync(envPath)) {
    return {};
  }

  const parsed: Record<string, string> = {};
  const lines = readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (line.length === 0 || line.startsWith("#")) {
      continue;
    }

    const eqIndex = line.indexOf("=");
    if (eqIndex <= 0) {
      continue;
    }

    const key = line.slice(0, eqIndex).trim();
    const value = line.slice(eqIndex + 1).trim();
    parsed[key] = value;
  }

  return parsed;
}

function resolveTestDatabaseUrl(): string {
  const fileEnv = readLocalEnvFile();
  const explicitTestUrl = process.env.DATABASE_URL_TEST ?? fileEnv.DATABASE_URL_TEST;
  if (explicitTestUrl !== undefined && explicitTestUrl.length > 0) {
    return explicitTestUrl;
  }

  const baseUrl = process.env.DATABASE_URL ?? fileEnv.DATABASE_URL;
  if (baseUrl === undefined || baseUrl.length === 0) {
    throw new Error(
      "Neither DATABASE_URL_TEST nor DATABASE_URL is configured for integration tests",
    );
  }

  const url = new URL(baseUrl);
  url.pathname = "/clinica_chang_test";
  return url.toString();
}

const CLIENT_META: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-psychology-service",
};

describe("psychology-service integration tests (clinica_chang_test)", () => {
  let pool: Pool;
  let db: AppDatabase;
  // Services run as the least-privilege role so Row-Level Security applies, as in production.
  let appPool: Pool;
  let appDb: AppDatabase;

  const runSuffix = generateUuidV7().replace(/-/g, "").slice(-10);

  let ownerPsychUserId: string;
  let otherPsychUserId: string;
  let doctorUserId: string;
  let adminUserId: string;
  let adminDoctorUserId: string;
  let secretaryUserId: string;

  let ownerPsychProfId: string;
  let otherPsychProfId: string;
  let doctorProfId: string;
  let adminDoctorProfId: string;

  let specialtyId: string;
  let roomId: string;
  let patientId: string;
  let encounter1Id: string;
  let encounter2Id: string;

  let ownerPsychActor: AuthActor;
  let otherPsychActor: AuthActor;
  let doctorActor: AuthActor;
  let adminActor: AuthActor;
  let adminDoctorActor: AuthActor;
  let secretaryActor: AuthActor;

  beforeAll(async () => {
    const connectionString = resolveTestDatabaseUrl();
    pool = new Pool({ connectionString });
    db = drizzle(pool, { schema });
    appPool = new Pool({ connectionString, options: "-c role=clinica_chang_app" });
    appDb = drizzle(appPool, { schema });

    ownerPsychUserId = generateUuidV7();
    otherPsychUserId = generateUuidV7();
    doctorUserId = generateUuidV7();
    adminUserId = generateUuidV7();
    adminDoctorUserId = generateUuidV7();
    secretaryUserId = generateUuidV7();

    ownerPsychProfId = generateUuidV7();
    otherPsychProfId = generateUuidV7();
    doctorProfId = generateUuidV7();
    adminDoctorProfId = generateUuidV7();

    specialtyId = generateUuidV7();
    roomId = generateUuidV7();
    patientId = generateUuidV7();
    encounter1Id = generateUuidV7();
    encounter2Id = generateUuidV7();

    const dummyHash =
      "scrypt$N=16384,r=8,p=1$00112233445566778899aabbccddeeff$00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";

    await db.insert(users).values([
      {
        id: ownerPsychUserId,
        email: `psych.owner.${runSuffix}@clinicachang.local`,
        passwordHash: dummyHash,
        fullName: "Dra. Helena Psicóloga Titular",
      },
      {
        id: otherPsychUserId,
        email: `psych.other.${runSuffix}@clinicachang.local`,
        passwordHash: dummyHash,
        fullName: "Dr. Marcos Outro Psicólogo",
      },
      {
        id: doctorUserId,
        email: `doctor.${runSuffix}@clinicachang.local`,
        passwordHash: dummyHash,
        fullName: "Dr. Carlos Médico",
      },
      {
        id: adminUserId,
        email: `admin.${runSuffix}@clinicachang.local`,
        passwordHash: dummyHash,
        fullName: "Ana Administradora",
      },
      {
        id: adminDoctorUserId,
        email: `admindoc.${runSuffix}@clinicachang.local`,
        passwordHash: dummyHash,
        fullName: "Dra. Lúcia Diretora Médica",
      },
      {
        id: secretaryUserId,
        email: `secretary.${runSuffix}@clinicachang.local`,
        passwordHash: dummyHash,
        fullName: "Paula Secretária",
      },
    ]);

    await db.insert(specialties).values({
      id: specialtyId,
      code: `PSICOLOGIA_${runSuffix}`,
      namePt: "Psicologia Clínica",
      recordDomain: "PSYCHOLOGY",
      defaultDurationMin: 50,
    });

    await db.insert(rooms).values({
      id: roomId,
      code: `PSI-${runSuffix.slice(0, 8)}`,
      namePt: "Consultório Psicologia",
      roomType: "PSYCHOLOGY",
    });

    await db.insert(professionals).values([
      {
        id: ownerPsychProfId,
        userId: ownerPsychUserId,
        councilType: "CRP",
        councilNumber: `03/${runSuffix.slice(0, 6)}A`,
        councilUf: "BA",
        cboCode: "2515-10",
        defaultRoomId: roomId,
        signatureTitlePt: "Psicóloga Clínica — CRP-03",
      },
      {
        id: otherPsychProfId,
        userId: otherPsychUserId,
        councilType: "CRP",
        councilNumber: `03/${runSuffix.slice(0, 6)}B`,
        councilUf: "BA",
        cboCode: "2515-10",
        defaultRoomId: roomId,
        signatureTitlePt: "Psicólogo Clínico — CRP-03",
      },
      {
        id: doctorProfId,
        userId: doctorUserId,
        councilType: "CRM",
        councilNumber: `BA${runSuffix.slice(0, 6)}C`,
        councilUf: "BA",
        cboCode: "2251-25",
        signatureTitlePt: "Médico Clínico — CRM-BA",
      },
      {
        id: adminDoctorProfId,
        userId: adminDoctorUserId,
        councilType: "CRM",
        councilNumber: `BA${runSuffix.slice(0, 6)}D`,
        councilUf: "BA",
        cboCode: "2251-25",
        signatureTitlePt: "Diretora Médica — CRM-BA",
      },
    ]);

    await db.insert(patients).values({
      id: patientId,
      fullName: `Paciente Psicologia ${runSuffix}`,
      birthDate: "1992-05-14",
      biologicalSex: "FEMALE",
      raceColor: "PARDA",
      motherName: "Maria da Silva",
      phone: "71999990001",
      createdBy: secretaryUserId,
    });

    await db.insert(encounters).values([
      {
        id: encounter1Id,
        patientId,
        professionalId: ownerPsychProfId,
        specialtyId,
        roomId,
        queueNumber: "P001",
        status: "IN_PROGRESS",
        checkedInBy: secretaryUserId,
      },
      {
        id: encounter2Id,
        patientId,
        professionalId: ownerPsychProfId,
        specialtyId,
        roomId,
        queueNumber: "P002",
        status: "IN_PROGRESS",
        checkedInBy: secretaryUserId,
      },
    ]);

    ownerPsychActor = {
      userId: ownerPsychUserId,
      roles: ["PSYCHOLOGIST"],
      activeRole: "PSYCHOLOGIST",
      isActive: true,
      professionalId: ownerPsychProfId,
      councilType: "CRP",
      councilNumber: `03/${runSuffix.slice(0, 6)}A`,
      councilActive: true,
    };

    otherPsychActor = {
      userId: otherPsychUserId,
      roles: ["PSYCHOLOGIST"],
      activeRole: "PSYCHOLOGIST",
      isActive: true,
      professionalId: otherPsychProfId,
      councilType: "CRP",
      councilNumber: `03/${runSuffix.slice(0, 6)}B`,
      councilActive: true,
    };

    doctorActor = {
      userId: doctorUserId,
      roles: ["DOCTOR"],
      activeRole: "DOCTOR",
      isActive: true,
      professionalId: doctorProfId,
      councilType: "CRM",
      councilNumber: `BA${runSuffix.slice(0, 6)}C`,
      councilActive: true,
    };

    adminActor = {
      userId: adminUserId,
      roles: ["ADMIN"],
      activeRole: "ADMIN",
      isActive: true,
      professionalId: null,
      councilType: null,
      councilNumber: null,
    };

    adminDoctorActor = {
      userId: adminDoctorUserId,
      roles: ["ADMIN", "DOCTOR"],
      activeRole: "ADMIN",
      isActive: true,
      professionalId: adminDoctorProfId,
      councilType: "CRM",
      councilNumber: `BA${runSuffix.slice(0, 6)}D`,
      councilActive: true,
    };

    secretaryActor = {
      userId: secretaryUserId,
      roles: ["SECRETARY"],
      activeRole: "SECRETARY",
      isActive: true,
      professionalId: null,
      councilType: null,
      councilNumber: null,
    };
  });

  afterAll(async () => {
    await appPool.end();
    await pool.end();
  });

  it("encrypts confidential notes at rest (AES-256-GCM), allows owning CRP psychologist full lifecycle, and enforces immutability after signing", async () => {
    const secretDemand = `SIGILO_ABSOLUTO_QUEIXA_${runSuffix}`;
    const secretEvolution = `SIGILO_EVOLUCAO_SESSAO_INTIMA_${runSuffix}`;
    const secretAddendum = `SIGILO_ADENDO_COMPLEMENTAR_${runSuffix}`;
    const multidisciplinarySummary =
      "Paciente em acompanhamento psicológico semanal com boa adesão.";

    // 1. Create DRAFT psychology record
    const created = await createPsychologyRecord(
      ownerPsychActor,
      patientId,
      {
        encounterId: encounter1Id,
        sessionNumber: 1,
        content: {
          schemaVersion: 1,
          demandOrComplaint: secretDemand,
          sessionEvolution: secretEvolution,
          therapeuticPlan: "Psicoterapia semanal orientada a regulação emocional.",
          interventions: "Escuta qualificada e psicoeducação.",
          riskAssessment: "Sem risco iminente.",
          nextSessionFocus: "Aprofundar rede de apoio.",
        },
        multidisciplinarySummary,
      },
      CLIENT_META,
      appDb,
    );

    expect(created.status).toBe("DRAFT");
    expect(created.signedAt).toBeNull();
    expect(created.contentHash).toBeNull();
    expect(created.sessionNumber).toBe(1);
    expect(created.content.demandOrComplaint).toBe(secretDemand);
    expect(created.content.sessionEvolution).toBe(secretEvolution);
    expect(created.multidisciplinarySummary).toBe(multidisciplinarySummary);

    // Verify raw DB row does NOT contain plaintext psychological notes
    const [rawRow] = await db
      .select()
      .from(psychologyRecords)
      .where(eq(psychologyRecords.id, created.id))
      .limit(1);

    expect(rawRow).toBeDefined();
    if (rawRow === undefined) {
      throw new Error("Expected raw psychology_records row");
    }

    expect(rawRow.encryptedPayload).toBeInstanceOf(Buffer);
    expect(rawRow.encryptionIv.length).toBe(12);
    expect(rawRow.encryptionAuthTag.length).toBe(16);
    expect(rawRow.encryptedPayload.toString("utf8")).not.toContain(secretDemand);
    expect(rawRow.encryptedPayload.toString("utf8")).not.toContain(secretEvolution);
    expect(rawRow.encryptedPayload.toString("latin1")).not.toContain(secretDemand);
    expect(rawRow.multidisciplinarySummary).toBe(multidisciplinarySummary);

    // 2. Update DRAFT record
    const updatedEvolution = `${secretEvolution}_ATUALIZADO`;
    const updated = await updatePsychologyRecord(
      ownerPsychActor,
      created.id,
      {
        content: {
          schemaVersion: 1,
          demandOrComplaint: secretDemand,
          sessionEvolution: updatedEvolution,
          therapeuticPlan: "Plano terapêutico revisado.",
        },
      },
      CLIENT_META,
      appDb,
    );
    expect(updated.content.sessionEvolution).toBe(updatedEvolution);

    // Cannot add addendum while still DRAFT
    await expect(
      addPsychologyAddendum(
        ownerPsychActor,
        created.id,
        { content: secretAddendum },
        CLIENT_META,
        appDb,
      ),
    ).rejects.toBeInstanceOf(PsychologyRecordConflictError);

    // 3. Sign record -> seals with SHA-256 contentHash and signedAt
    const signed = await signPsychologyRecord(ownerPsychActor, created.id, CLIENT_META, appDb);
    expect(signed.status).toBe("SIGNED");
    expect(signed.signedAt).toBeInstanceOf(Date);
    expect(signed.contentHash).toHaveLength(64);

    // 4. Attempting to update or re-sign a SIGNED record fails with 409 PsychologyRecordImmutableError
    await expect(
      updatePsychologyRecord(
        ownerPsychActor,
        created.id,
        { multidisciplinarySummary: "Tentativa de alteração pós-assinatura" },
        CLIENT_META,
        appDb,
      ),
    ).rejects.toBeInstanceOf(PsychologyRecordImmutableError);

    await expect(
      signPsychologyRecord(ownerPsychActor, created.id, CLIENT_META, appDb),
    ).rejects.toBeInstanceOf(PsychologyRecordImmutableError);

    // 5. Append encrypted addendum to SIGNED record
    const addendum = await addPsychologyAddendum(
      ownerPsychActor,
      created.id,
      {
        content: secretAddendum,
        reason: "Complementação após contato com responsável.",
      },
      CLIENT_META,
      appDb,
    );

    expect(addendum.psychologyRecordId).toBe(created.id);
    expect(addendum.content).toBe(secretAddendum);
    expect(addendum.contentHash).toHaveLength(64);

    // Verify raw addendum row does NOT contain plaintext
    const [rawAddendum] = await db
      .select()
      .from(psychologyRecordAddendums)
      .where(eq(psychologyRecordAddendums.id, addendum.id))
      .limit(1);

    expect(rawAddendum).toBeDefined();
    expect(rawAddendum?.encryptedContent.toString("utf8")).not.toContain(secretAddendum);

    // 6. Owning psychologist can list and read decrypted record + addendum
    const listed = await listPatientPsychologyRecords(
      ownerPsychActor,
      patientId,
      CLIENT_META,
      appDb,
    );
    expect(listed.length).toBeGreaterThanOrEqual(1);
    const found = listed.find((item) => item.id === created.id);
    expect(found).toBeDefined();
    expect(found?.content.sessionEvolution).toBe(updatedEvolution);
    expect(found?.addendums).toHaveLength(1);
    expect(found?.addendums[0]?.content).toBe(secretAddendum);

    const byId = await getPsychologyRecordById(ownerPsychActor, created.id, CLIENT_META, appDb);
    expect(byId.id).toBe(created.id);
    expect(byId.addendums).toHaveLength(1);

    // 7. Verify audit trail recorded all operations with ZERO psychological plaintext
    const recordAuditRows = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.patientId, patientId));

    const actions = recordAuditRows.map((row) => row.action);
    expect(actions).toContain("PSYCHOLOGY_RECORD_CREATED");
    expect(actions).toContain("PSYCHOLOGY_RECORD_UPDATED");
    expect(actions).toContain("PSYCHOLOGY_RECORD_SIGNED");
    expect(actions).toContain("PSYCHOLOGY_ADDENDUM_CREATED");
    expect(actions).toContain("PSYCHOLOGY_RECORDS_VIEWED");
    expect(actions).toContain("PSYCHOLOGY_RECORD_VIEWED");

    const serializedMetadata = JSON.stringify(recordAuditRows.map((row) => row.metadata));
    expect(serializedMetadata).not.toContain(secretDemand);
    expect(serializedMetadata).not.toContain(secretEvolution);
    expect(serializedMetadata).not.toContain(secretAddendum);
  });

  it("rejects DOCTOR, ADMIN, ADMIN + DOCTOR, SECRETARY, and a DIFFERENT PSYCHOLOGIST with 403 AuthorizationError", async () => {
    const ownedRecord = await createPsychologyRecord(
      ownerPsychActor,
      patientId,
      {
        encounterId: encounter2Id,
        sessionNumber: 2,
        content: {
          schemaVersion: 1,
          demandOrComplaint: "Sessão 2 confidencial.",
          sessionEvolution: "Evolução sigilosa da sessão 2.",
        },
      },
      CLIENT_META,
      appDb,
    );

    const forbiddenNonPsychActors: readonly AuthActor[] = [
      doctorActor,
      adminActor,
      adminDoctorActor,
      secretaryActor,
    ];

    for (const actor of forbiddenNonPsychActors) {
      await expect(
        listPatientPsychologyRecords(actor, patientId, CLIENT_META, appDb),
      ).rejects.toSatisfy((err: unknown) => err instanceof AuthorizationError && err.statusCode === 403);

      await expect(
        getPsychologyRecordById(actor, ownedRecord.id, CLIENT_META, appDb),
      ).rejects.toSatisfy((err: unknown) => err instanceof AuthorizationError && err.statusCode === 403);

      await expect(
        createPsychologyRecord(
          actor,
          patientId,
          {
            encounterId: encounter2Id,
            content: {
              schemaVersion: 1,
              demandOrComplaint: "Acesso indevido",
              sessionEvolution: "Acesso indevido",
            },
          },
          CLIENT_META,
          appDb,
        ),
      ).rejects.toSatisfy((err: unknown) => err instanceof AuthorizationError && err.statusCode === 403);

      await expect(
        updatePsychologyRecord(
          actor,
          ownedRecord.id,
          { multidisciplinarySummary: "Tentativa indevida" },
          CLIENT_META,
          appDb,
        ),
      ).rejects.toSatisfy((err: unknown) => err instanceof AuthorizationError && err.statusCode === 403);

      await expect(
        signPsychologyRecord(actor, ownedRecord.id, CLIENT_META, appDb),
      ).rejects.toSatisfy((err: unknown) => err instanceof AuthorizationError && err.statusCode === 403);

      await expect(
        addPsychologyAddendum(
          actor,
          ownedRecord.id,
          { content: "Adendo indevido" },
          CLIENT_META,
          appDb,
        ),
      ).rejects.toSatisfy((err: unknown) => err instanceof AuthorizationError && err.statusCode === 403);
    }

    // Different PSYCHOLOGIST (active CRP, but NOT the owner of ownedRecord)
    // 1. Listing returns zero records belonging to ownerPsychActor
    const otherList = await listPatientPsychologyRecords(
      otherPsychActor,
      patientId,
      CLIENT_META,
      appDb,
    );
    expect(otherList).toHaveLength(0);

    // 2. Direct read, update, sign, and addendum on another psychologist's record -> 403 AuthorizationError
    await expect(
      getPsychologyRecordById(otherPsychActor, ownedRecord.id, CLIENT_META, appDb),
    ).rejects.toSatisfy((err: unknown) => err instanceof AuthorizationError && err.statusCode === 403);

    await expect(
      updatePsychologyRecord(
        otherPsychActor,
        ownedRecord.id,
        { multidisciplinarySummary: "Outro psicólogo tentando editar" },
        CLIENT_META,
        appDb,
      ),
    ).rejects.toSatisfy((err: unknown) => err instanceof AuthorizationError && err.statusCode === 403);

    await expect(
      signPsychologyRecord(otherPsychActor, ownedRecord.id, CLIENT_META, appDb),
    ).rejects.toSatisfy((err: unknown) => err instanceof AuthorizationError && err.statusCode === 403);

    await expect(
      addPsychologyAddendum(
        otherPsychActor,
        ownedRecord.id,
        { content: "Outro psicólogo tentando adicionar adendo" },
        CLIENT_META,
        appDb,
      ),
    ).rejects.toSatisfy((err: unknown) => err instanceof AuthorizationError && err.statusCode === 403);

    // 3. Verify ACCESS_DENIED events were durably recorded in audit_logs
    const deniedEvents = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.action, "ACCESS_DENIED"),
          eq(auditLogs.resourceType, "psychology_record"),
          eq(auditLogs.resourceId, ownedRecord.id),
        ),
      );
    expect(deniedEvents.length).toBeGreaterThanOrEqual(5);
  });

  it("hides psychology rows from the application role outside the owner's scope (RLS)", async () => {
    const unscoped = await appDb
      .select({ id: psychologyRecords.id })
      .from(psychologyRecords)
      .where(eq(psychologyRecords.patientId, patientId));
    expect(unscoped).toHaveLength(0);

    const foreignScope = await appDb.transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('app.psychologist_id', ${otherPsychProfId}, true)`);
      return tx
        .select({ id: psychologyRecords.id })
        .from(psychologyRecords)
        .where(eq(psychologyRecords.psychologistId, ownerPsychProfId));
    });
    expect(foreignScope).toHaveLength(0);

    const ownScope = await appDb.transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('app.psychologist_id', ${ownerPsychProfId}, true)`);
      return tx
        .select({ id: psychologyRecords.id })
        .from(psychologyRecords)
        .where(eq(psychologyRecords.patientId, patientId));
    });
    expect(ownScope.length).toBeGreaterThan(0);

    // The retention guard still sees the records even though the caller cannot.
    await expect(
      appDb.delete(patients).where(eq(patients.id, patientId)),
    ).rejects.toMatchObject({ cause: { code: "42501" } });
  });
});
