import { createHash, randomBytes } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { Pool } from "pg";
import type { PoolClient } from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import {
  auditLogs,
  clinics,
  consentTerms,
  observations,
  sessions,
  userMfaRecoveryCodes,
  userRememberedDevices,
  userRoles,
  users,
  userTermsAcceptances,
} from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import { recordPlatformAuditEvent } from "@/lib/audit/audit-service";
import { CLINIC_EXPORT_TABLES } from "@/lib/platform/clinic-export";
import { setClinicStatus } from "@/lib/platform/clinic-operations";
import { APP_ROLE } from "@/test/app-role-privileges";
import { OWNER_ROLE } from "@/test/database-owner";
import { buildClinicGraph } from "@/test/isolation/clinic-graph";
import { GLOBAL_TABLES } from "@/test/tenancy-classification";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { TestDatabases } from "@/test/test-clinic";

function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

async function runAsAppRole(
  pool: Pool,
  run: (client: PoolClient) => Promise<void>,
): Promise<{ readonly ok: boolean; readonly code?: string; readonly message?: string }> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(`SET LOCAL ROLE ${APP_ROLE}`);
    await run(client);
    return { ok: true };
  } catch (error: unknown) {
    const code =
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      typeof error.code === "string"
        ? error.code
        : undefined;
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, ...(code === undefined ? {} : { code }), message };
  } finally {
    await client.query("ROLLBACK");
    client.release();
  }
}

async function runAsOwnerRolledBack(
  pool: Pool,
  run: (client: PoolClient) => Promise<void>,
): Promise<{ readonly ok: boolean; readonly code?: string; readonly message?: string }> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(`SET LOCAL ROLE ${OWNER_ROLE}`);
    await run(client);
    return { ok: true };
  } catch (error: unknown) {
    const code =
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      typeof error.code === "string"
        ? error.code
        : undefined;
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, ...(code === undefined ? {} : { code }), message };
  } finally {
    await client.query("ROLLBACK");
    client.release();
  }
}

describe("verifiable clinic purge mechanism (migration 0075)", () => {
  let pool: Pool;
  let databases: TestDatabases;

  beforeAll(() => {
    pool = new Pool({ connectionString: inject("testDatabaseUrl"), max: 2 });
    databases = openTestDatabases();
  });

  afterAll(async () => {
    await databases.end();
    await pool.end();
  });

  it("matches CLINIC_EXPORT_TABLES to 100% of clinic-scoped tables in the PostgreSQL catalog", async () => {
    const { rows } = await pool.query<{ table_name: string }>(`
      SELECT c.relname AS table_name
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public'
         AND c.relkind IN ('r', 'p')
         AND NOT c.relispartition
       ORDER BY c.relname
    `);
    const catalogClinicTables = rows
      .map((row) => row.table_name)
      .filter((name) => !GLOBAL_TABLES.has(name));
    expect([...CLINIC_EXPORT_TABLES]).toEqual(catalogClinicTables);
  });

  it("denies clinica_chang_app EXECUTE on purge functions and blocks GUC spoofing on all immutability triggers", async () => {
    const clinicA = await createTestClinic(databases);
    const graphA = await buildClinicGraph(clinicA);

    // Sign consent term too so trg_consent_terms_immutable is exercised.
    await databases.owner
      .update(consentTerms)
      .set({
        status: "SIGNED",
        signedAt: new Date(),
        signerName: "Paciente Teste",
        signerRole: "PATIENT",
        contentHash: sha256Hex("signed-consent"),
      })
      .where(eq(consentTerms.id, graphA.ids.consentTermId));

    // Suspend clinic A so even the clinic status condition is satisfied if someone spoofs the GUC.
    await setClinicStatus(databases.owner, {
      clinic: clinicA.clinicId,
      status: "SUSPENDED",
      source: "test",
    });

    const callPurge = await runAsAppRole(pool, async (client) => {
      await client.query("SELECT public.purge_suspended_clinic($1::uuid)", [clinicA.clinicId]);
    });
    expect(callPurge.ok).toBe(false);
    expect(callPurge.code).toBe("42501");
    expect(callPurge.message).toContain("permission denied for function purge_suspended_clinic");

    const callHelper = await runAsAppRole(pool, async (client) => {
      await client.query("SELECT public.is_clinic_purge_delete_allowed($1::uuid, NULL)", [
        clinicA.clinicId,
      ]);
    });
    expect(callHelper.ok).toBe(false);
    expect(callHelper.code).toBe("42501");

    // Attempt to spoof app.clinic_purge_id as clinica_chang_app across immutable tables.
    for (const target of [
      {
        label: "signed clinical_records",
        sql: "DELETE FROM public.clinical_records WHERE id = $1::uuid",
        id: graphA.ids.clinicalRecordId,
      },
      {
        label: "signed psychology_records",
        sql: "DELETE FROM public.psychology_records WHERE id = $1::uuid",
        id: graphA.ids.psychologyRecordId,
        psychologistId: graphA.ids.psychologistProfessionalId,
      },
      {
        label: "clinical_documents",
        sql: "DELETE FROM public.clinical_documents WHERE id = $1::uuid",
        id: graphA.ids.documentId,
      },
      {
        label: "signed consent_terms",
        sql: "DELETE FROM public.consent_terms WHERE id = $1::uuid",
        id: graphA.ids.consentTermId,
      },
      {
        label: "attachments",
        sql: "DELETE FROM public.attachments WHERE id = $1::uuid",
        id: graphA.ids.attachmentId,
      },
    ]) {
      const outcome = await runAsAppRole(pool, async (client) => {
        await client.query("SELECT set_config('app.clinic_id', $1, true)", [clinicA.clinicId]);
        await client.query("SELECT set_config('app.clinic_purge_id', $1, true)", [
          clinicA.clinicId,
        ]);
        if (target.psychologistId !== undefined) {
          await client.query("SELECT set_config('app.psychologist_id', $1, true)", [
            target.psychologistId,
          ]);
        }
        await client.query(target.sql, [target.id]);
      });
      expect(outcome.ok, `app role must not bypass ${target.label}`).toBe(false);
      expect(outcome.code, `expected 42501 on ${target.label}`).toBe("42501");
    }
  });

  it("refuses purging an ACTIVE clinic and blocks owner cross-clinic deletes, UPDATEs, and TRUNCATEs", async () => {
    const clinicA = await createTestClinic(databases);
    const graphA = await buildClinicGraph(clinicA);
    const clinicB = await createTestClinic(databases);
    const graphB = await buildClinicGraph(clinicB);

    // Active clinic purge must fail.
    const activePurge = await runAsOwnerRolledBack(pool, async (client) => {
      await client.query("SELECT public.purge_suspended_clinic($1::uuid)", [clinicA.clinicId]);
    });
    expect(activePurge.ok).toBe(false);
    expect(activePurge.code).toBe("42501");
    expect(activePurge.message).toContain("must be SUSPENDED");

    // Suspend clinic A, keep clinic B active.
    await setClinicStatus(databases.owner, {
      clinic: clinicA.clinicId,
      status: "SUSPENDED",
      source: "test",
    });

    // Owner setting purge GUC to clinic A must NOT delete clinic B's signed record.
    const crossClinicDelete = await runAsOwnerRolledBack(pool, async (client) => {
      await client.query("SELECT set_config('app.clinic_purge_id', $1, true)", [clinicA.clinicId]);
      await client.query("DELETE FROM public.clinical_records WHERE id = $1::uuid", [
        graphB.ids.clinicalRecordId,
      ]);
    });
    expect(crossClinicDelete.ok).toBe(false);
    expect(crossClinicDelete.code).toBe("42501");

    // Owner setting purge GUC to clinic A must STILL NOT UPDATE a signed record or TRUNCATE audit_logs.
    const updateSigned = await runAsOwnerRolledBack(pool, async (client) => {
      await client.query("SELECT set_config('app.clinic_purge_id', $1, true)", [clinicA.clinicId]);
      await client.query(
        "UPDATE public.clinical_records SET assessment = 'tampered' WHERE id = $1::uuid",
        [graphA.ids.clinicalRecordId],
      );
    });
    expect(updateSigned.ok).toBe(false);
    expect(updateSigned.code).toBe("42501");

    const truncateAudit = await runAsOwnerRolledBack(pool, async (client) => {
      await client.query("SELECT set_config('app.clinic_purge_id', $1, true)", [clinicA.clinicId]);
      await client.query("TRUNCATE public.audit_logs");
    });
    expect(truncateAudit.ok).toBe(false);
    expect(truncateAudit.code).toBe("42501");
  });

  it("purges 100% of suspended clinic A (including self-ref FKs, signed records, and orphan users) while preserving clinic B and shared users", async () => {
    const clinicA = await createTestClinic(databases);
    const graphA = await buildClinicGraph(clinicA);
    const clinicB = await createTestClinic(databases);
    await buildClinicGraph(clinicB);

    // Add self-referencing rows in clinic A:
    // 1. A superseded observation row (observations.supersedes_id -> observations.id)
    const [existingObs] = await databases.owner
      .select()
      .from(observations)
      .where(eq(observations.clinicId, clinicA.clinicId))
      .limit(1);
    expect(existingObs).toBeDefined();
    if (existingObs !== undefined) {
      await clinicA.scope.run((tx) =>
        tx.insert(observations).values({
          patientId: existingObs.patientId,
          encounterId: existingObs.encounterId,
          triageId: existingObs.triageId,
          clinicalRecordId: existingObs.clinicalRecordId,
          examOrderId: existingObs.examOrderId,
          code: existingObs.code,
          value: existingObs.value,
          unit: existingObs.unit,
          measuredAt: new Date(),
          source: existingObs.source,
          recordedByUserId: existingObs.recordedByUserId,
          supersedesId: existingObs.id,
        }),
      );
    }

    // 2. A signed consent term AND a reissued consent term (consent_terms.reissued_from_id -> consent_terms.id)
    await databases.owner
      .update(consentTerms)
      .set({
        status: "SIGNED",
        signedAt: new Date(),
        signerName: "Paciente Assinante",
        signerRole: "PATIENT",
        contentHash: sha256Hex("consent-a-signed"),
      })
      .where(eq(consentTerms.id, graphA.ids.consentTermId));
    await clinicA.scope.run((tx) =>
      tx.insert(consentTerms).values({
        patientId: graphA.ids.patientId,
        encounterId: graphA.ids.encounterId,
        professionalId: graphA.ids.doctorProfessionalId,
        templateKey: "TCLE_GERAL",
        title: "Termo reemitido",
        bodyText: "Corpo reemitido",
        tokenHash: sha256Hex(randomBytes(16).toString("hex")),
        expiresAt: new Date(Date.now() + 60_000),
        reissuedFromId: graphA.ids.consentTermId,
      }),
    );

    // 3. Give an orphan user of clinic A global rows (terms acceptance, remembered device, recovery code, session, platform audit log).
    const orphanUserId = graphA.ids.adminUserId;
    await databases.owner.insert(userTermsAcceptances).values({
      userId: orphanUserId,
      termsVersion: "0.1-2026-12-28",
      ipAddress: "127.0.0.1",
      userAgent: "vitest-purge",
    });
    await databases.owner.insert(userRememberedDevices).values({
      userId: orphanUserId,
      tokenHash: sha256Hex(`dev-${orphanUserId}`),
      label: "Chrome no Linux",
      expiresAt: new Date(Date.now() + 86_400_000),
    });
    await databases.owner.insert(userMfaRecoveryCodes).values({
      userId: orphanUserId,
      codeHash: sha256Hex(`rec-${orphanUserId}`),
    });
    await databases.owner.insert(sessions).values({
      userId: orphanUserId,
      tokenHash: sha256Hex(`sess-${orphanUserId}`),
      expiresAt: new Date(Date.now() + 86_400_000),
      activeClinicId: clinicA.clinicId,
    });
    await recordPlatformAuditEvent(databases.owner, {
      actorId: orphanUserId,
      actorRole: "ADMIN",
      action: "LOGIN_SUCCESS",
      resourceType: "auth",
      resourceId: orphanUserId,
    });

    // 4. Share clinic A's doctor account with clinic B (multi-clinic user) and give them a session active on clinic A + terms acceptance.
    const sharedUserId = graphA.ids.doctorUserId;
    await clinicB.scope.run((tx) =>
      tx.insert(userRoles).values({ userId: sharedUserId, role: "DOCTOR" }),
    );
    await databases.owner.insert(userTermsAcceptances).values({
      userId: sharedUserId,
      termsVersion: "0.1-2026-12-28",
      ipAddress: "127.0.0.1",
      userAgent: "vitest-purge-shared",
    });
    const sharedSessionId = generateUuidV7();
    await databases.owner.insert(sessions).values({
      id: sharedSessionId,
      userId: sharedUserId,
      tokenHash: sha256Hex(`sess-shared-${sharedSessionId}`),
      expiresAt: new Date(Date.now() + 86_400_000),
      activeClinicId: clinicA.clinicId,
    });

    // Suspend clinic A and execute purge_suspended_clinic.
    await setClinicStatus(databases.owner, {
      clinic: clinicA.clinicId,
      status: "SUSPENDED",
      source: "test",
    });

    const purgeResult = await databases.owner.execute<{ counts: Record<string, number> }>(
      sql`SELECT public.purge_suspended_clinic(${clinicA.clinicId}::uuid) AS counts`,
    );
    const counts = purgeResult.rows[0]?.counts;
    expect(counts).toBeDefined();
    expect(counts?.clinics).toBe(1);
    expect(counts?.clinical_records).toBeGreaterThanOrEqual(1);
    expect(counts?.psychology_records).toBeGreaterThanOrEqual(1);
    expect(counts?.clinical_record_addendums).toBeGreaterThanOrEqual(1);
    expect(counts?.psychology_record_addendums).toBeGreaterThanOrEqual(1);
    expect(counts?.audit_logs).toBeGreaterThanOrEqual(1);
    expect(counts?.data_subject_requests).toBeGreaterThanOrEqual(1);
    expect(counts?.patient_privacy_records).toBeGreaterThanOrEqual(1);
    expect(counts?.user_terms_acceptances).toBe(1);
    expect(counts?.users).toBe(3); // admin, secretary, psychologist deleted; shared doctor preserved!

    // Verify 0 rows remain for clinic A across EVERY clinic-scoped table and clinics.
    const clinicARow = await databases.owner
      .select({ id: clinics.id })
      .from(clinics)
      .where(eq(clinics.id, clinicA.clinicId));
    expect(clinicARow).toHaveLength(0);

    for (const tableName of CLINIC_EXPORT_TABLES) {
      const remaining = await databases.owner.execute<{ count: string }>(
        sql`SELECT count(*)::text AS count FROM public.${sql.identifier(tableName)} WHERE clinic_id = ${clinicA.clinicId}::uuid`,
      );
      expect(Number(remaining.rows[0]?.count ?? -1), `${tableName} must have 0 rows for A`).toBe(0);
    }

    // Verify orphan user is gone along with their terms acceptances & sessions.
    expect(
      await databases.owner.select({ id: users.id }).from(users).where(eq(users.id, orphanUserId)),
    ).toHaveLength(0);
    expect(
      await databases.owner
        .select({ id: userTermsAcceptances.id })
        .from(userTermsAcceptances)
        .where(eq(userTermsAcceptances.userId, orphanUserId)),
    ).toHaveLength(0);

    // Verify shared multi-clinic user is 100% intact, with session detached from purged clinic A.
    expect(
      await databases.owner.select({ id: users.id }).from(users).where(eq(users.id, sharedUserId)),
    ).toHaveLength(1);
    expect(
      await databases.owner
        .select({ id: userRoles.id })
        .from(userRoles)
        .where(and(eq(userRoles.userId, sharedUserId), eq(userRoles.clinicId, clinicB.clinicId))),
    ).toHaveLength(1);
    expect(
      await databases.owner
        .select({ id: userTermsAcceptances.id })
        .from(userTermsAcceptances)
        .where(eq(userTermsAcceptances.userId, sharedUserId)),
    ).toHaveLength(1);
    const [sharedSession] = await databases.owner
      .select({ activeClinicId: sessions.activeClinicId })
      .from(sessions)
      .where(eq(sessions.id, sharedSessionId));
    expect(sharedSession).toEqual({ activeClinicId: null });

    // Verify Clinic B is 100% untouched across ALL clinic tables.
    expect(
      await databases.owner
        .select({ id: clinics.id })
        .from(clinics)
        .where(eq(clinics.id, clinicB.clinicId)),
    ).toHaveLength(1);
    for (const tableName of CLINIC_EXPORT_TABLES) {
      const remainingB = await databases.owner.execute<{ count: string }>(
        sql`SELECT count(*)::text AS count FROM public.${sql.identifier(tableName)} WHERE clinic_id = ${clinicB.clinicId}::uuid`,
      );
      expect(
        Number(remainingB.rows[0]?.count ?? 0),
        `Clinic B must keep its rows in ${tableName}`,
      ).toBeGreaterThanOrEqual(1);
    }

    // Verify platform audit logs without orphan actor remain untouched.
    const platformEvent = await recordPlatformAuditEvent(databases.owner, {
      actorRole: "PLATFORM",
      action: "CLINIC_DELETED",
      resourceType: "clinic",
      resourceId: clinicA.clinicId,
      metadata: { targetClinicId: clinicA.clinicId },
    });
    const [storedPlatformEvent] = await databases.owner
      .select({ id: auditLogs.id, clinicId: auditLogs.clinicId })
      .from(auditLogs)
      .where(eq(auditLogs.id, platformEvent.id));
    expect(storedPlatformEvent).toEqual({ id: platformEvent.id, clinicId: null });
  });
});
