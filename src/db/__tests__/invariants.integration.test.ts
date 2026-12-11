import { createHash } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { asPlatformDb, platformTransaction } from "@/db";
import type { PlatformDb } from "@/db";
import * as schema from "@/db/schema";
import {
  auditLogs,
  clinicalDocumentFiles,
  clinicalDocuments,
  clinicalRecordAddendums,
  clinicalRecords,
  encounters,
  patientAllergyReports,
  patientOnboardingLinks,
  patients,
  professionals,
  rooms,
  specialties,
  users,
} from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import { LEGACY_CLINIC_ID } from "@/db/clinic-id";
import { createTenantScope } from "@/db/tenant-scope";
import { clinicSessionOptions } from "@/test/test-clinic";

function extractPgErrorCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) {
    return undefined;
  }

  if ("code" in error && typeof error.code === "string") {
    return error.code;
  }

  if ("cause" in error && typeof error.cause === "object" && error.cause !== null) {
    if ("code" in error.cause && typeof error.cause.code === "string") {
      return error.cause.code;
    }
  }

  return undefined;
}

async function expectPgErrorCode(
  operation: () => Promise<unknown>,
  expectedCode: string,
): Promise<void> {
  let caught: unknown;
  try {
    await operation();
  } catch (error: unknown) {
    caught = error;
  }

  expect(caught).toBeDefined();
  expect(extractPgErrorCode(caught)).toBe(expectedCode);
}

describe("PostgreSQL immutability, retention, and atomic audit invariants", () => {
  let pool: Pool;
  let db: PlatformDb;

  const runSuffix = generateUuidV7().replace(/-/g, "").slice(-12);
  let userId: string;
  let professionalId: string;
  let specialtyId: string;
  let roomId: string;
  let patientId: string;
  let encounterId: string;
  let signedClinicalRecordId: string;
  let addendumId: string;
  let auditLogId: string;
  let documentFileId: string;

  beforeAll(async () => {
    pool = new Pool({
      connectionString: inject("testDatabaseUrl"),
      options: clinicSessionOptions(LEGACY_CLINIC_ID),
    });
    db = asPlatformDb(drizzle(pool, { schema }));

    userId = generateUuidV7();
    professionalId = generateUuidV7();
    specialtyId = generateUuidV7();
    roomId = generateUuidV7();
    patientId = generateUuidV7();
    encounterId = generateUuidV7();
    signedClinicalRecordId = generateUuidV7();
    addendumId = generateUuidV7();

    await db.insert(users).values({
      id: userId,
      email: `invariant.test.${runSuffix}@clinicachang.local`,
      passwordHash: "scrypt$N=16384,r=8,p=1$00112233445566778899aabbccddeeff$00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff",
      fullName: "Dr. Invariant Test",
    });

    await db.insert(rooms).values({
      id: roomId,
      code: `TST-${runSuffix.slice(0, 8)}`,
      namePt: `Sala Teste ${runSuffix}`,
      roomType: "GENERAL",
    });

    await db.insert(specialties).values({
      id: specialtyId,
      code: `SPEC_${runSuffix}`,
      namePt: `Especialidade Teste ${runSuffix}`,
      recordDomain: "MEDICAL",
      payloadSchemaKey: "general_medicine_v1",
      defaultDurationMin: 30,
    });

    await db.insert(professionals).values({
      id: professionalId,
      userId,
      councilType: "CRM",
      councilNumber: `T${runSuffix}`,
      councilUf: "BA",
      cboCode: "225125",
      defaultRoomId: roomId,
      signatureTitlePt: `Dr. Invariant Test — CRM-BA T${runSuffix}`,
    });

    await db.insert(patients).values({
      id: patientId,
      fullName: `Paciente Invariante ${runSuffix}`,
      birthDate: "1990-05-15",
      biologicalSex: "FEMALE",
      phone: "71999998888",
      createdBy: userId,
    });

    await db.insert(encounters).values({
      id: encounterId,
      patientId,
      professionalId,
      specialtyId,
      roomId,
      queueNumber: `Q${runSuffix.slice(0, 6)}`,
      priorityLevel: "NORMAL",
      status: "FINISHED",
      checkedInBy: userId,
    });

    const recordHash = createHash("sha256")
      .update(`signed-record-${signedClinicalRecordId}`)
      .digest("hex");

    await db.insert(clinicalRecords).values({
      id: signedClinicalRecordId,
      encounterId,
      patientId,
      professionalId,
      specialtyId,
      subjective: "Cefaleia leve há 2 dias.",
      objective: "PA 120x80 mmHg, afebril.",
      assessment: "Cefaleia tensional.",
      plan: "Hidratação e analgésico comum se dor.",
      schemaVersion: "general_medicine_v1",
      specialtyPayload: { schemaVersion: 1 },
      status: "SIGNED",
      signedAt: new Date(),
      contentHash: recordHash,
    });

    const addendumHash = createHash("sha256")
      .update(`addendum-${addendumId}`)
      .digest("hex");

    await db.insert(clinicalRecordAddendums).values({
      id: addendumId,
      clinicalRecordId: signedClinicalRecordId,
      authorProfessionalId: professionalId,
      reason: "Complemento de conduta",
      content: "Orientado retorno em 7 dias se persistência dos sintomas.",
      contentHash: addendumHash,
    });

    const documentId = generateUuidV7();
    documentFileId = generateUuidV7();
    const pdfHash = createHash("sha256").update(`pdf-${documentId}`).digest("hex");
    await db.insert(clinicalDocuments).values({
      id: documentId,
      encounterId,
      patientId,
      professionalId,
      documentType: "PRESCRIPTION",
      payload: { schemaVersion: 1, body: "Dipirona 500mg" },
      verificationCode: `CC-${runSuffix.slice(0, 4).toUpperCase()}-INV`,
      pdfSha256: pdfHash,
    });
    await db.insert(clinicalDocumentFiles).values({
      id: documentFileId,
      documentId,
      kind: "ISSUED_PDF",
      storageBucket: "invariants-test",
      storageKey: `documents/${documentId}/issued.pdf`,
      sha256: pdfHash,
      byteSize: 1024,
    });

    const createdAudit = await createTenantScope(LEGACY_CLINIC_ID, db).run((tx) =>
      recordAuditEvent(tx, {
        actorId: userId,
        actorRole: "DOCTOR",
        action: "CLINICAL_RECORD_SIGNED",
        resourceType: "clinical_record",
        resourceId: signedClinicalRecordId,
        patientId,
        ipAddress: "127.0.0.1",
        metadata: { source: "integration_test_fixture" },
      }),
    );
    auditLogId = createdAudit.id;
  });

  afterAll(async () => {
    await pool.end();
  });

  it("blocks UPDATE on a SIGNED clinical_records row with SQLSTATE 42501", async () => {
    await expectPgErrorCode(
      () =>
        db
          .update(clinicalRecords)
          .set({ assessment: "Tentativa de alteração indevida" })
          .where(eq(clinicalRecords.id, signedClinicalRecordId)),
      "42501",
    );
  });

  it("blocks DELETE on a SIGNED clinical_records row with SQLSTATE 42501", async () => {
    await expectPgErrorCode(
      () =>
        db
          .delete(clinicalRecords)
          .where(eq(clinicalRecords.id, signedClinicalRecordId)),
      "42501",
    );
  });

  it("blocks UPDATE and DELETE on clinical_record_addendums with SQLSTATE 42501", async () => {
    await expectPgErrorCode(
      () =>
        db
          .update(clinicalRecordAddendums)
          .set({ content: "Tentativa de alterar adendo" })
          .where(eq(clinicalRecordAddendums.id, addendumId)),
      "42501",
    );

    await expectPgErrorCode(
      () =>
        db
          .delete(clinicalRecordAddendums)
          .where(eq(clinicalRecordAddendums.id, addendumId)),
      "42501",
    );
  });

  it("blocks UPDATE and DELETE on audit_logs with SQLSTATE 42501", async () => {
    await expectPgErrorCode(
      () =>
        db
          .update(auditLogs)
          .set({ action: "TAMPERED" })
          .where(eq(auditLogs.id, auditLogId)),
      "42501",
    );

    await expectPgErrorCode(
      () => db.delete(auditLogs).where(eq(auditLogs.id, auditLogId)),
      "42501",
    );
  });

  it("blocks UPDATE and DELETE on clinical_document_files with SQLSTATE 42501", async () => {
    await expectPgErrorCode(
      () =>
        db
          .update(clinicalDocumentFiles)
          .set({ sha256: "0".repeat(64) })
          .where(eq(clinicalDocumentFiles.id, documentFileId)),
      "42501",
    );

    await expectPgErrorCode(
      () => db.delete(clinicalDocumentFiles).where(eq(clinicalDocumentFiles.id, documentFileId)),
      "42501",
    );
  });

  it("denies the application role UPDATE and DELETE on append-only tables", async () => {
    const result = await db.execute<{ table_name: string; can_update: boolean; can_delete: boolean }>(sql`
      SELECT t.table_name,
        has_table_privilege('clinica_chang_app', t.table_name, 'UPDATE') AS can_update,
        has_table_privilege('clinica_chang_app', t.table_name, 'DELETE') AS can_delete
      FROM (VALUES ('audit_logs'), ('clinical_document_files')) AS t(table_name)
    `);

    expect(result.rows).toEqual([
      { table_name: "audit_logs", can_update: false, can_delete: false },
      { table_name: "clinical_document_files", can_update: false, can_delete: false },
    ]);
  });

  it("blocks TRUNCATE on protected tables with SQLSTATE 42501", async () => {
    for (const table of [auditLogs, clinicalRecordAddendums, clinicalDocumentFiles]) {
      await expectPgErrorCode(
        () =>
          platformTransaction(db, async (tx) => {
            await tx.execute(sql`TRUNCATE ${table}`);
          }),
        "42501",
      );
    }
  });

  it("blocks DELETE on a patient with linked clinical_records with SQLSTATE 42501", async () => {
    await expectPgErrorCode(
      () => db.delete(patients).where(eq(patients.id, patientId)),
      "42501",
    );
  });

  it("lets a patient allergy report leave PENDING_REVIEW exactly once and never be deleted", async () => {
    const linkId = generateUuidV7();
    await db.insert(patientOnboardingLinks).values({
      id: linkId,
      tokenHash: createHash("sha256").update(`invariant-link-${linkId}`).digest("hex"),
      createdByUserId: userId,
      expiresAt: new Date(Date.now() + 60_000),
      usedAt: new Date(),
      patientId,
    });
    const reportId = generateUuidV7();
    await db.insert(patientAllergyReports).values({
      id: reportId,
      patientId,
      source: "ONBOARDING",
      onboardingLinkId: linkId,
      reportedText: "Dipirona e pólen",
    });

    await expectPgErrorCode(
      () =>
        db
          .update(patientAllergyReports)
          .set({ reportedText: "Nenhuma" })
          .where(eq(patientAllergyReports.id, reportId)),
      "42501",
    );
    await expectPgErrorCode(
      () => db.delete(patientAllergyReports).where(eq(patientAllergyReports.id, reportId)),
      "42501",
    );

    await db
      .update(patientAllergyReports)
      .set({
        status: "DISMISSED",
        reviewedByProfessionalId: professionalId,
        reviewedAt: new Date(),
        dismissReason: "Relato duplicado",
      })
      .where(eq(patientAllergyReports.id, reportId));

    await expectPgErrorCode(
      () =>
        db
          .update(patientAllergyReports)
          .set({ status: "PENDING_REVIEW", reviewedByProfessionalId: null, reviewedAt: null, dismissReason: null })
          .where(eq(patientAllergyReports.id, reportId)),
      "42501",
    );
    await expectPgErrorCode(
      () =>
        db
          .update(patientAllergyReports)
          .set({ dismissReason: "Outro motivo" })
          .where(eq(patientAllergyReports.id, reportId)),
      "42501",
    );

    const [stored] = await db
      .select({ status: patientAllergyReports.status, dismissReason: patientAllergyReports.dismissReason })
      .from(patientAllergyReports)
      .where(eq(patientAllergyReports.id, reportId));
    expect(stored).toEqual({ status: "DISMISSED", dismissReason: "Relato duplicado" });

    const privileges = await db.execute<{ can_delete: boolean }>(sql`
      SELECT has_table_privilege('clinica_chang_app', 'patient_allergy_reports', 'DELETE') AS can_delete
    `);
    expect(privileges.rows).toEqual([{ can_delete: false }]);
  });

  it("writes audit_logs atomically inside a transaction and rolls back when the outer transaction aborts", async () => {
    const committedResourceId = generateUuidV7();
    const committedEvent = await createTenantScope(LEGACY_CLINIC_ID, db).run(async (tx) => {
      return recordAuditEvent(tx, {
        actorId: userId,
        actorRole: "DOCTOR",
        action: "CLINICAL_RECORD_VIEWED",
        resourceType: "clinical_record",
        resourceId: committedResourceId,
        patientId,
        ipAddress: "127.0.0.1",
        metadata: { scenario: "commit" },
      });
    });

    const [persisted] = await db
      .select({ id: auditLogs.id, resourceId: auditLogs.resourceId })
      .from(auditLogs)
      .where(eq(auditLogs.id, committedEvent.id))
      .limit(1);

    expect(persisted).toBeDefined();
    expect(persisted?.resourceId).toBe(committedResourceId);

    const rolledBackResourceId = generateUuidV7();
    let rolledBackEventId: string | undefined;

    await expect(
      createTenantScope(LEGACY_CLINIC_ID, db).run(async (tx) => {
        const event = await recordAuditEvent(tx, {
          actorId: userId,
          actorRole: "DOCTOR",
          action: "CLINICAL_RECORD_VIEWED",
          resourceType: "clinical_record",
          resourceId: rolledBackResourceId,
          patientId,
          ipAddress: "127.0.0.1",
          metadata: { scenario: "rollback" },
        });
        rolledBackEventId = event.id;
        throw new Error("Simulated outer transaction abort");
      }),
    ).rejects.toThrow("Simulated outer transaction abort");

    expect(rolledBackEventId).toBeDefined();

    const rolledBackRows = await db
      .select({ id: auditLogs.id })
      .from(auditLogs)
      .where(eq(auditLogs.resourceId, rolledBackResourceId));

    expect(rolledBackRows).toHaveLength(0);
  });
});
