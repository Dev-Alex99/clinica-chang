import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Client, Pool } from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { LEGACY_CLINIC_ID } from "@/db/clinic-id";
import * as schema from "@/db/schema";
import { patients } from "@/db/schema";
import { createTenantScope } from "@/db/tenant-scope";
import { generateUuidV7 } from "@/db/uuid";
import { getClinicBranding } from "@/lib/clinic/clinic-branding";
import { findTenancyViolations } from "@/test/tenancy-classification";
import {
  databaseAtMigration,
  dropDatabase,
  migrateToLatest,
  migrationDatabaseUrl,
} from "@/test/migration-database";

/** Last migration before the contract: production runs the expand and every batch, as clinic nº 1. */
const PRE_CONTRACT_TAG = "0030_clinic_configuration_membership";
const DUMMY_HASH =
  "scrypt$N=16384,r=8,p=1$00112233445566778899aabbccddeeff$00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";

interface ClinicOneIds {
  readonly userId: string;
  readonly professionalId: string;
  readonly roomId: string;
  readonly specialtyId: string;
  readonly patientId: string;
  readonly encounterId: string;
  readonly signedRecordId: string;
  readonly documentId: string;
  readonly auditLogId: string;
  readonly loginAuditId: string;
}

/**
 * Clinic nº 1 as production holds it after the expand: rows written without clinic_id, which the
 * expand default (COALESCE(app.clinic_id, nº 1)) filed under clinic nº 1, and its own brand.
 */
async function seedClinicOne(client: Client, ids: ClinicOneIds): Promise<void> {
  const statements: ReadonlyArray<readonly [string, readonly unknown[]]> = [
    [
      `UPDATE clinics SET display_name = 'Clínica Chang', legal_name = 'Clínica Chang Ltda', cnpj = '11.222.333/0001-81',
         address_street = 'Rua Demo', address_number = '11', city = 'Pau Brasil', address_uf = 'BA'
       WHERE id = $1`,
      [LEGACY_CLINIC_ID],
    ],
    [
      `INSERT INTO users (id, email, password_hash, full_name) VALUES ($1, 'contract.doctor@clinicachang.local', $2, 'Dr. Demo')`,
      [ids.userId, DUMMY_HASH],
    ],
    [
      `INSERT INTO user_roles (id, user_id, role) VALUES ($1, $2, 'DOCTOR')`,
      [generateUuidV7(), ids.userId],
    ],
    [`INSERT INTO rooms (id, code, name_pt) VALUES ($1, 'CONS-01', 'Consultório 1')`, [ids.roomId]],
    [
      `INSERT INTO specialties (id, code, name_pt, record_domain, payload_schema_key)
       VALUES ($1, 'GENERAL_MEDICINE', 'Clínica Geral', 'MEDICAL', 'general_medicine_v1')`,
      [ids.specialtyId],
    ],
    [
      `INSERT INTO professionals (id, user_id, council_type, council_number, cbo_code, signature_title_pt, default_room_id)
       VALUES ($1, $2, 'CRM', '12345', '225125', 'Médico', $3)`,
      [ids.professionalId, ids.userId, ids.roomId],
    ],
    [
      `INSERT INTO professional_specialties (professional_id, specialty_id, is_primary) VALUES ($1, $2, true)`,
      [ids.professionalId, ids.specialtyId],
    ],
    [
      `INSERT INTO patients (id, full_name, birth_date, biological_sex, phone, created_by)
       VALUES ($1, 'Paciente Demo', '1980-05-05', 'MALE', '73999990000', $2)`,
      [ids.patientId, ids.userId],
    ],
    [
      `INSERT INTO encounters (id, patient_id, professional_id, specialty_id, room_id, queue_number, checked_in_by, status)
       VALUES ($1, $2, $3, $4, $5, 'A001', $6, 'FINISHED')`,
      [ids.encounterId, ids.patientId, ids.professionalId, ids.specialtyId, ids.roomId, ids.userId],
    ],
    [
      `INSERT INTO clinical_records (id, encounter_id, patient_id, professional_id, specialty_id, schema_version,
         status, signed_at, content_hash)
       VALUES ($1, $2, $3, $4, $5, 'general_medicine_v1', 'SIGNED', now(), repeat('a', 64))`,
      [ids.signedRecordId, ids.encounterId, ids.patientId, ids.professionalId, ids.specialtyId],
    ],
    [
      `INSERT INTO clinical_documents (id, encounter_id, patient_id, professional_id, document_type, payload,
         verification_code, pdf_sha256)
       VALUES ($1, $2, $3, $4, 'PRESCRIPTION', '{}'::jsonb, 'CC-CONTRACT-TEST-0001', repeat('d', 64))`,
      [ids.documentId, ids.encounterId, ids.patientId, ids.professionalId],
    ],
    [
      `INSERT INTO audit_logs (id, actor_id, action, resource_type, resource_id, patient_id)
       VALUES ($1, $2, 'CLINICAL_RECORD_SIGNED', 'clinical_record', $3, $4),
              ($5, $2, 'LOGIN_SUCCESS', 'session', NULL, NULL)`,
      [ids.auditLogId, ids.userId, ids.signedRecordId, ids.patientId, ids.loginAuditId],
    ],
  ];
  for (const [text, values] of statements) {
    await client.query(text, [...values]);
  }
}

/** Physical version of each row: an UPDATE (a backfill) would write a new xmin/ctid. */
async function rowVersions(client: Client): Promise<string[]> {
  const result = await client.query<{ version: string }>(
    `SELECT t || ':' || v AS version FROM (
       SELECT 'clinical_records' AS t, id, xmin::text || '/' || ctid::text AS v FROM clinical_records
       UNION ALL SELECT 'clinical_documents', id, xmin::text || '/' || ctid::text FROM clinical_documents
       UNION ALL SELECT 'audit_logs', id, xmin::text || '/' || ctid::text FROM audit_logs
       UNION ALL SELECT 'clinics', id, xmin::text || '/' || ctid::text FROM clinics
     ) rows ORDER BY t, id`,
  );
  return result.rows.map((row) => row.version);
}

describe("contract migration of clinic nº 1's database after the expand", () => {
  let databaseUrl: string;
  const ids: ClinicOneIds = {
    userId: generateUuidV7(),
    professionalId: generateUuidV7(),
    roomId: generateUuidV7(),
    specialtyId: generateUuidV7(),
    patientId: generateUuidV7(),
    encounterId: generateUuidV7(),
    signedRecordId: generateUuidV7(),
    documentId: generateUuidV7(),
    auditLogId: generateUuidV7(),
    loginAuditId: generateUuidV7(),
  };
  let versionsBefore: string[] = [];
  let owner: Client;
  let appPool: Pool;

  beforeAll(async () => {
    databaseUrl = migrationDatabaseUrl(inject("testDatabaseUrl"), "tenant_contract");
    await databaseAtMigration(databaseUrl, PRE_CONTRACT_TAG, async (client) => {
      await seedClinicOne(client, ids);
      versionsBefore = await rowVersions(client);
    });
    await migrateToLatest(databaseUrl);
    owner = new Client({ connectionString: databaseUrl });
    await owner.connect();
    appPool = new Pool({
      connectionString: databaseUrl,
      max: 2,
      options: "-c role=clinica_chang_app",
    });
  });

  afterAll(async () => {
    await appPool.end();
    await owner.end();
    await dropDatabase(databaseUrl);
  });

  it("changes no row: signed records, issued documents, audit and the clinic keep their versions", async () => {
    expect(versionsBefore).toHaveLength(5);
    expect(await rowVersions(owner)).toEqual(versionsBefore);
  });

  it("leaves a schema with strict forced RLS and validated composite foreign keys", async () => {
    expect(await findTenancyViolations(owner)).toEqual([]);
    const notValidated = await owner.query<{ name: string }>(
      `SELECT conname AS name FROM pg_constraint WHERE contype = 'f' AND NOT convalidated`,
    );
    expect(notValidated.rows).toEqual([]);
    const legacy = await owner.query<{ name: string }>(
      `SELECT relname AS name FROM pg_class
       WHERE relname IN ('clinic_settings', 'idx_appointments_date_status', 'idx_encounters_checked_in_at')`,
    );
    expect(legacy.rows).toEqual([]);
  });

  it("keeps clinic nº 1 working for the app, with its brand intact, and shows nothing without a scope", async () => {
    const app = drizzle(appPool, { schema });
    const scope = createTenantScope(LEGACY_CLINIC_ID, app);

    const branding = await scope.run((tx) => getClinicBranding(tx));
    const visiblePatients = await scope.run((tx) => tx.select({ id: patients.id }).from(patients));
    const unscoped = await app.execute<{ rows: number }>(
      sql`SELECT count(*)::int AS rows FROM patients`,
    );

    expect(branding).toMatchObject({
      clinicId: LEGACY_CLINIC_ID,
      name: "Clínica Chang",
      legalName: "Clínica Chang Ltda",
      cnpj: "11.222.333/0001-81",
      verificationPrefix: "CC",
    });
    expect(visiblePatients).toEqual([{ id: ids.patientId }]);
    expect(unscoped.rows[0]?.rows).toBe(0);
  });

  it("keeps the audit trail where the expand filed it, and files new platform events without a clinic", async () => {
    const app = drizzle(appPool, { schema });
    const history = await createTenantScope(LEGACY_CLINIC_ID, app).run((tx) =>
      tx.execute<{ id: string }>(sql`SELECT id FROM audit_logs ORDER BY id`),
    );
    const platformEvent = generateUuidV7();
    await app.execute(
      sql`INSERT INTO audit_logs (id, action, resource_type) VALUES (${platformEvent}, 'LOGIN_FAILED', 'auth')`,
    );
    const stored = await owner.query<{ clinic_id: string | null }>(
      `SELECT clinic_id FROM audit_logs WHERE id = $1`,
      [platformEvent],
    );

    expect(history.rows.map((row) => row.id)).toEqual([ids.auditLogId, ids.loginAuditId].sort());
    expect(stored.rows).toEqual([{ clinic_id: null }]);
  });
});
