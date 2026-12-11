import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AppDatabase } from "@/db";
import { auditLogs, patients, psychologyRecordAddendums, psychologyRecords } from "@/db/schema";
import type { TenantScope } from "@/db/tenant-scope";
import { generateUuidV7 } from "@/db/uuid";
import { AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor, Role } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { TestDatabases } from "@/test/test-clinic";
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
import { grantChartAccess } from "@/lib/clinical/chart-access-service";

const CLIENT_META: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-psychology-service",
};

function staffActor(
  userId: string,
  roles: readonly [Role, ...Role[]],
  professional: { readonly id: string; readonly councilType: "CRM" | "CRP" } | null,
): AuthActor {
  return {
    userId,
    roles,
    activeRole: roles[0],
    isActive: true,
    professionalId: professional?.id ?? null,
    councilType: professional?.councilType ?? null,
    councilNumber: professional === null ? null : `${professional.councilType}-TESTE`,
    ...(professional === null ? {} : { councilActive: true }),
  };
}

describe("psychology-service integration tests (clinica_chang_test)", () => {
  let databases: TestDatabases;
  // Raw reads as schema owner (no RLS), to look at what is stored at rest.
  let db: AppDatabase;
  // Services run in a clinic scope on the least-privilege role, so Row-Level Security applies.
  let appDb: AppDatabase;
  let scope: TenantScope;

  const runSuffix = generateUuidV7().replace(/-/g, "").slice(-10);

  let ownerPsychProfId: string;
  let otherPsychProfId: string;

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
    databases = openTestDatabases();
    db = databases.owner;
    appDb = databases.app;
    const clinic = await createTestClinic(databases);
    scope = clinic.scope;
    const { fixtures } = clinic;

    const ownerPsych = await fixtures.professional({ councilType: "CRP" });
    const otherPsych = await fixtures.professional({ councilType: "CRP" });
    const doctor = await fixtures.professional({ councilType: "CRM" });
    const adminUserId = await fixtures.user({ roles: ["ADMIN"] });
    const adminDoctorUserId = await fixtures.user({ roles: [] });
    const adminDoctorProfId = await fixtures.member(adminDoctorUserId, {
      roles: ["ADMIN", "DOCTOR"],
      councilType: "CRM",
    });
    if (adminDoctorProfId === null) {
      throw new Error("Expected a CRM profile for the admin doctor");
    }
    const secretaryUserId = await fixtures.user({ roles: ["SECRETARY"] });
    ownerPsychProfId = ownerPsych.professionalId;
    otherPsychProfId = otherPsych.professionalId;

    const specialtyId = await fixtures.specialty({ recordDomain: "PSYCHOLOGY" });
    const roomId = await fixtures.room();
    patientId = await fixtures.patient();
    const encounter = { patientId, professionalId: ownerPsychProfId, specialtyId, roomId };
    encounter1Id = await fixtures.encounter(encounter);
    encounter2Id = await fixtures.encounter(encounter);

    ownerPsychActor = staffActor(ownerPsych.userId, ["PSYCHOLOGIST"], {
      id: ownerPsychProfId,
      councilType: "CRP",
    });
    otherPsychActor = staffActor(otherPsych.userId, ["PSYCHOLOGIST"], {
      id: otherPsychProfId,
      councilType: "CRP",
    });
    doctorActor = staffActor(doctor.userId, ["DOCTOR"], {
      id: doctor.professionalId,
      councilType: "CRM",
    });
    adminActor = staffActor(adminUserId, ["ADMIN"], null);
    adminDoctorActor = staffActor(adminDoctorUserId, ["ADMIN", "DOCTOR"], {
      id: adminDoctorProfId,
      councilType: "CRM",
    });
    secretaryActor = staffActor(secretaryUserId, ["SECRETARY"], null);
  });

  afterAll(async () => {
    await databases.end();
  });

  it("encrypts confidential notes at rest (AES-256-GCM), allows owning CRP psychologist full lifecycle, and enforces immutability after signing", async () => {
    const secretDemand = `SIGILO_ABSOLUTO_QUEIXA_${runSuffix}`;
    const secretEvolution = `SIGILO_EVOLUCAO_SESSAO_INTIMA_${runSuffix}`;
    const secretAddendum = `SIGILO_ADENDO_COMPLEMENTAR_${runSuffix}`;
    const multidisciplinarySummary =
      "Paciente em acompanhamento psicológico semanal com boa adesão.";

    // 1. Create DRAFT psychology record
    const created = await createPsychologyRecord(
      scope,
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
      scope,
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
    );
    expect(updated.content.sessionEvolution).toBe(updatedEvolution);

    // Cannot add addendum while still DRAFT
    await expect(
      addPsychologyAddendum(
        scope,
        ownerPsychActor,
        created.id,
        { content: secretAddendum },
        CLIENT_META,
      ),
    ).rejects.toBeInstanceOf(PsychologyRecordConflictError);

    // 3. Sign record -> seals with SHA-256 contentHash and signedAt
    const signed = await signPsychologyRecord(scope, ownerPsychActor, created.id, CLIENT_META);
    expect(signed.status).toBe("SIGNED");
    expect(signed.signedAt).toBeInstanceOf(Date);
    expect(signed.contentHash).toHaveLength(64);

    // 4. Attempting to update or re-sign a SIGNED record fails with 409 PsychologyRecordImmutableError
    await expect(
      updatePsychologyRecord(
        scope,
        ownerPsychActor,
        created.id,
        { multidisciplinarySummary: "Tentativa de alteração pós-assinatura" },
        CLIENT_META,
      ),
    ).rejects.toBeInstanceOf(PsychologyRecordImmutableError);

    await expect(
      signPsychologyRecord(scope, ownerPsychActor, created.id, CLIENT_META),
    ).rejects.toBeInstanceOf(PsychologyRecordImmutableError);

    // 5. Append encrypted addendum to SIGNED record
    const addendum = await addPsychologyAddendum(
      scope,
      ownerPsychActor,
      created.id,
      {
        content: secretAddendum,
        reason: "Complementação após contato com responsável.",
      },
      CLIENT_META,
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
      scope,
      ownerPsychActor,
      patientId,
      CLIENT_META,
    );
    expect(listed.length).toBeGreaterThanOrEqual(1);
    const found = listed.find((item) => item.id === created.id);
    expect(found).toBeDefined();
    expect(found?.content.sessionEvolution).toBe(updatedEvolution);
    expect(found?.addendums).toHaveLength(1);
    expect(found?.addendums[0]?.content).toBe(secretAddendum);

    const byId = await getPsychologyRecordById(scope, ownerPsychActor, created.id, CLIENT_META);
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
      scope,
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
    );

    const forbiddenNonPsychActors: readonly AuthActor[] = [
      doctorActor,
      adminActor,
      adminDoctorActor,
      secretaryActor,
    ];

    for (const actor of forbiddenNonPsychActors) {
      await expect(
        listPatientPsychologyRecords(scope, actor, patientId, CLIENT_META),
      ).rejects.toSatisfy(
        (err: unknown) => err instanceof AuthorizationError && err.statusCode === 403,
      );

      await expect(
        getPsychologyRecordById(scope, actor, ownedRecord.id, CLIENT_META),
      ).rejects.toSatisfy(
        (err: unknown) => err instanceof AuthorizationError && err.statusCode === 403,
      );

      await expect(
        createPsychologyRecord(
          scope,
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
        ),
      ).rejects.toSatisfy(
        (err: unknown) => err instanceof AuthorizationError && err.statusCode === 403,
      );

      await expect(
        updatePsychologyRecord(
          scope,
          actor,
          ownedRecord.id,
          { multidisciplinarySummary: "Tentativa indevida" },
          CLIENT_META,
        ),
      ).rejects.toSatisfy(
        (err: unknown) => err instanceof AuthorizationError && err.statusCode === 403,
      );

      await expect(
        signPsychologyRecord(scope, actor, ownedRecord.id, CLIENT_META),
      ).rejects.toSatisfy(
        (err: unknown) => err instanceof AuthorizationError && err.statusCode === 403,
      );

      await expect(
        addPsychologyAddendum(
          scope,
          actor,
          ownedRecord.id,
          { content: "Adendo indevido" },
          CLIENT_META,
        ),
      ).rejects.toSatisfy(
        (err: unknown) => err instanceof AuthorizationError && err.statusCode === 403,
      );
    }

    // Different PSYCHOLOGIST (active CRP, but NOT the owner of ownedRecord)
    // 1. Listing (opened with a reason, spec 03 D5) returns zero records belonging to ownerPsychActor
    await grantChartAccess(
      scope,
      otherPsychActor,
      { patientId, reasonCode: "CARE_COORDINATION" },
      CLIENT_META,
    );
    const otherList = await listPatientPsychologyRecords(
      scope,
      otherPsychActor,
      patientId,
      CLIENT_META,
    );
    expect(otherList).toHaveLength(0);

    // 2. Direct read, update, sign, and addendum on another psychologist's record -> 403 AuthorizationError
    await expect(
      getPsychologyRecordById(scope, otherPsychActor, ownedRecord.id, CLIENT_META),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof AuthorizationError && err.statusCode === 403,
    );

    await expect(
      updatePsychologyRecord(
        scope,
        otherPsychActor,
        ownedRecord.id,
        { multidisciplinarySummary: "Outro psicólogo tentando editar" },
        CLIENT_META,
      ),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof AuthorizationError && err.statusCode === 403,
    );

    await expect(
      signPsychologyRecord(scope, otherPsychActor, ownedRecord.id, CLIENT_META),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof AuthorizationError && err.statusCode === 403,
    );

    await expect(
      addPsychologyAddendum(
        scope,
        otherPsychActor,
        ownedRecord.id,
        { content: "Outro psicólogo tentando adicionar adendo" },
        CLIENT_META,
      ),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof AuthorizationError && err.statusCode === 403,
    );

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

  it("hides psychology rows from the application role outside the clinic and owner scope (RLS)", async () => {
    const unscoped = await appDb
      .select({ id: psychologyRecords.id })
      .from(psychologyRecords)
      .where(eq(psychologyRecords.patientId, patientId));
    expect(unscoped).toHaveLength(0);

    const foreignScope = await scope.run(async (tx) => {
      await tx.execute(sql`SELECT set_config('app.psychologist_id', ${otherPsychProfId}, true)`);
      return tx
        .select({ id: psychologyRecords.id })
        .from(psychologyRecords)
        .where(eq(psychologyRecords.psychologistId, ownerPsychProfId));
    });
    expect(foreignScope).toHaveLength(0);

    const ownScope = await scope.run(async (tx) => {
      await tx.execute(sql`SELECT set_config('app.psychologist_id', ${ownerPsychProfId}, true)`);
      return tx
        .select({ id: psychologyRecords.id })
        .from(psychologyRecords)
        .where(eq(psychologyRecords.patientId, patientId));
    });
    expect(ownScope.length).toBeGreaterThan(0);

    // The retention guard still sees the records even though the caller cannot.
    await expect(
      scope.run((tx) => tx.delete(patients).where(eq(patients.id, patientId))),
    ).rejects.toMatchObject({ cause: { code: "42501" } });
  });
});
