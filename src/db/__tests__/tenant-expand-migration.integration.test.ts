import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { Client } from "pg";
import { LEGACY_CLINIC_ID } from "@/db/clinic-id";
import { generateUuidV7 } from "@/db/uuid";
import {
  databaseAtMigration,
  dropDatabase,
  MIGRATION_TEST_TIMEOUT_MS,
  migrateToLatest,
  migrationDatabaseUrl,
} from "@/test/migration-database";

/** Last migration before multi-tenancy: the state production is in when the expand ships. */
const PRE_TENANCY_TAG = "0018_patient_allergy_reports";
const DUMMY_HASH =
  "scrypt$N=16384,r=8,p=1$00112233445566778899aabbccddeeff$00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";

function expandDatabaseUrl(testDatabaseUrl: string): string {
  return migrationDatabaseUrl(testDatabaseUrl, "tenant_expand");
}

/** Builds the database at the pre-tenancy state; `seed` runs against that old schema. */
function databaseBeforeExpand(
  databaseUrl: string,
  seed: (client: Client) => Promise<void>,
): Promise<void> {
  return databaseAtMigration(databaseUrl, PRE_TENANCY_TAG, seed);
}

interface DemoIds {
  readonly userId: string;
  readonly professionalId: string;
  readonly psychologistId: string;
  readonly roomId: string;
  readonly specialtyId: string;
  readonly patientId: string;
  readonly encounterId: string;
  readonly psychologyEncounterId: string;
  readonly signedRecordId: string;
  readonly addendumId: string;
  readonly signedPsychologyRecordId: string;
  readonly documentId: string;
  readonly documentFileId: string;
  readonly auditLogId: string;
}

/** Demo data written with the pre-tenancy schema (raw SQL: the current schema has clinic_id). */
async function seedDemoData(client: Client, ids: DemoIds): Promise<void> {
  const statements: ReadonlyArray<readonly [string, readonly unknown[]]> = [
    [
      `INSERT INTO clinic_settings (id, clinic_name, address, city, phone, email, cnpj, cnes)
       VALUES ('default', 'Clínica Demo', 'Rua Demo, 1 - Centro', 'Itabuna/BA', '7333330000',
               'contato@demo.local', '00.000.000/0001-00', '1234567')`,
      [],
    ],
    [
      `INSERT INTO users (id, email, password_hash, full_name) VALUES
         ($1, 'expand.doctor@clinicachang.local', $3, 'Dr. Demo'),
         ($2, 'expand.psych@clinicachang.local', $3, 'Dra. Psicóloga Demo')`,
      [ids.userId, ids.psychologistId, DUMMY_HASH],
    ],
    [
      `INSERT INTO user_roles (id, user_id, role) VALUES ($1, $2, 'DOCTOR')`,
      [generateUuidV7(), ids.userId],
    ],
    [`INSERT INTO rooms (id, code, name_pt) VALUES ($1, 'CONS-01', 'Consultório 1')`, [ids.roomId]],
    [
      `INSERT INTO specialties (id, code, name_pt, record_domain) VALUES ($1, 'GENERAL_MEDICINE', 'Clínica Geral', 'MEDICAL')`,
      [ids.specialtyId],
    ],
    [
      `INSERT INTO professionals (id, user_id, council_type, council_number, cbo_code, signature_title_pt)
       VALUES ($1, $2, 'CRM', '12345', '225125', 'Médico'), ($3, $4, 'CRP', '54321', '251510', 'Psicóloga')`,
      [ids.professionalId, ids.userId, generateUuidV7(), ids.psychologistId],
    ],
    [
      `INSERT INTO patients (id, full_name, birth_date, biological_sex, phone, created_by)
       VALUES ($1, 'Paciente Demo', '1980-05-05', 'MALE', '73999990000', $2)`,
      [ids.patientId, ids.userId],
    ],
    [
      `INSERT INTO encounters (id, patient_id, professional_id, specialty_id, room_id, queue_number, checked_in_by, status)
       VALUES ($1, $3, $4, $5, $6, 'A001', $7, 'FINISHED'), ($2, $3, $4, $5, $6, 'A002', $7, 'FINISHED')`,
      [
        ids.encounterId,
        ids.psychologyEncounterId,
        ids.patientId,
        ids.professionalId,
        ids.specialtyId,
        ids.roomId,
        ids.userId,
      ],
    ],
    [
      `INSERT INTO clinical_records (id, encounter_id, patient_id, professional_id, specialty_id, schema_version,
         status, signed_at, content_hash)
       VALUES ($1, $2, $3, $4, $5, 'general_medicine_v1', 'SIGNED', now(), repeat('a', 64))`,
      [ids.signedRecordId, ids.encounterId, ids.patientId, ids.professionalId, ids.specialtyId],
    ],
    [
      `INSERT INTO clinical_record_addendums (id, clinical_record_id, author_professional_id, reason, content, content_hash)
       VALUES ($1, $2, $3, 'Correção', 'Adendo', repeat('b', 64))`,
      [ids.addendumId, ids.signedRecordId, ids.professionalId],
    ],
    [
      `INSERT INTO psychology_records (id, encounter_id, patient_id, psychologist_id, encrypted_payload,
         encryption_iv, encryption_auth_tag, encryption_key_id, status, signed_at, content_hash)
       VALUES ($1, $2, $3, (SELECT id FROM professionals WHERE user_id = $4), '\\x00', '\\x00', '\\x00', 'k1',
               'SIGNED', now(), repeat('c', 64))`,
      [ids.signedPsychologyRecordId, ids.psychologyEncounterId, ids.patientId, ids.psychologistId],
    ],
    [
      `INSERT INTO clinical_documents (id, encounter_id, patient_id, professional_id, document_type, payload,
         verification_code, pdf_sha256)
       VALUES ($1, $2, $3, $4, 'PRESCRIPTION', '{}'::jsonb, 'CC-EXPAND-TEST-0001', repeat('d', 64))`,
      [ids.documentId, ids.encounterId, ids.patientId, ids.professionalId],
    ],
    [
      `INSERT INTO clinical_document_files (id, document_id, kind, storage_bucket, storage_key, sha256, byte_size)
       VALUES ($1, $2, 'ISSUED_PDF', 'documents', 'expand/test.pdf', repeat('d', 64), 10)`,
      [ids.documentFileId, ids.documentId],
    ],
    [
      `INSERT INTO audit_logs (id, actor_id, action, resource_type, resource_id, patient_id)
       VALUES ($1, $2, 'CLINICAL_RECORD_SIGNED', 'clinical_record', $3, $4)`,
      [ids.auditLogId, ids.userId, ids.signedRecordId, ids.patientId],
    ],
  ];
  for (const [text, values] of statements) {
    await client.query(text, [...values]);
  }
}

/** Rows whose physical version proves they were never UPDATEd: an UPDATE writes a new xmin/ctid. */
const FROZEN_ROWS: ReadonlyArray<readonly [table: string, key: keyof DemoIds]> = [
  ["clinical_records", "signedRecordId"],
  ["clinical_record_addendums", "addendumId"],
  ["psychology_records", "signedPsychologyRecordId"],
  ["clinical_documents", "documentId"],
  ["clinical_document_files", "documentFileId"],
  ["audit_logs", "auditLogId"],
];

async function rowVersions(client: Client, ids: DemoIds): Promise<Record<string, string>> {
  const versions: Record<string, string> = {};
  for (const [table, key] of FROZEN_ROWS) {
    const result = await client.query<{ version: string }>(
      `SELECT xmin::text || '/' || ctid::text AS version FROM ${table} WHERE id = $1`,
      [ids[key]],
    );
    versions[table] = result.rows[0]?.version ?? "missing";
  }
  return versions;
}

async function enabledTriggers(client: Client): Promise<readonly string[]> {
  const result = await client.query<{ name: string }>(
    `SELECT tgrelid::regclass::text || '.' || tgname || ':' || tgenabled::text AS name
     FROM pg_trigger WHERE NOT tgisinternal ORDER BY 1`,
  );
  return result.rows.map((row) => row.name);
}

describe(
  "expand migration of an existing single-clinic database",
  { timeout: MIGRATION_TEST_TIMEOUT_MS },
  () => {
    let databaseUrl: string;

    beforeAll(() => {
      databaseUrl = expandDatabaseUrl(inject("testDatabaseUrl"));
    });

    afterAll(async () => {
      await dropDatabase(databaseUrl);
    }, MIGRATION_TEST_TIMEOUT_MS);

    it("puts every existing row in clinic nº 1 without UPDATEs and keeps the immutability triggers", async () => {
      const ids: DemoIds = {
        userId: generateUuidV7(),
        professionalId: generateUuidV7(),
        psychologistId: generateUuidV7(),
        roomId: generateUuidV7(),
        specialtyId: generateUuidV7(),
        patientId: generateUuidV7(),
        encounterId: generateUuidV7(),
        psychologyEncounterId: generateUuidV7(),
        signedRecordId: generateUuidV7(),
        addendumId: generateUuidV7(),
        signedPsychologyRecordId: generateUuidV7(),
        documentId: generateUuidV7(),
        documentFileId: generateUuidV7(),
        auditLogId: generateUuidV7(),
      };
      let versionsBefore: Record<string, string> = {};
      let triggersBefore: readonly string[] = [];
      await databaseBeforeExpand(databaseUrl, async (client) => {
        await seedDemoData(client, ids);
        versionsBefore = await rowVersions(client, ids);
        triggersBefore = await enabledTriggers(client);
      });

      await migrateToLatest(databaseUrl);

      const client = new Client({ connectionString: databaseUrl });
      await client.connect();
      try {
        const tables = await client.query<{ table_name: string }>(
          `SELECT table_name FROM information_schema.columns
         WHERE table_schema = 'public' AND column_name = 'clinic_id' ORDER BY 1`,
        );
        const outsideClinicOne: string[] = [];
        let rowsInClinicOne = 0;
        for (const { table_name: table } of tables.rows) {
          const counts = await client.query<{ total: number; other: number }>(
            `SELECT count(*)::int AS total,
                  count(*) FILTER (WHERE clinic_id IS DISTINCT FROM $1)::int AS other
           FROM ${table}`,
            [LEGACY_CLINIC_ID],
          );
          rowsInClinicOne += counts.rows[0]?.total ?? 0;
          if ((counts.rows[0]?.other ?? 0) > 0) {
            outsideClinicOne.push(table);
          }
        }

        expect(tables.rows.length).toBeGreaterThan(25);
        expect(rowsInClinicOne).toBeGreaterThanOrEqual(14);
        expect(outsideClinicOne).toEqual([]);
        expect(await rowVersions(client, ids)).toEqual(versionsBefore);
        // Every trigger of before the expand is still there and enabled; later migrations may add more.
        expect(await enabledTriggers(client)).toEqual(expect.arrayContaining([...triggersBefore]));
        expect(triggersBefore).toEqual(
          expect.arrayContaining([
            "clinical_records.trg_clinical_records_immutable:O",
            "clinical_documents.trg_clinical_documents_immutable:O",
            "audit_logs.trg_audit_logs_append_only:O",
          ]),
        );

        const clinic = await client.query(
          `SELECT slug, display_name, cnpj, cnes, address_street, city, phone, email, verification_prefix, status
         FROM clinics WHERE id = $1`,
          [LEGACY_CLINIC_ID],
        );
        expect(clinic.rows).toEqual([
          {
            slug: "clinica-chang",
            display_name: "Clínica Demo",
            cnpj: "00.000.000/0001-00",
            cnes: "1234567",
            address_street: "Rua Demo, 1 - Centro",
            city: "Itabuna/BA",
            phone: "7333330000",
            email: "contato@demo.local",
            verification_prefix: "CC",
            status: "ACTIVE",
          },
        ]);
      } finally {
        await client.end();
      }
    });

    it("gives clinic nº 1 the branding the PDFs print today when no settings were saved", async () => {
      await databaseBeforeExpand(databaseUrl, async () => {});

      await migrateToLatest(databaseUrl);

      const client = new Client({ connectionString: databaseUrl });
      await client.connect();
      try {
        const clinic = await client.query(
          `SELECT display_name, cnpj, address_street, address_number, address_neighborhood, address_cep,
                address_uf, city, verification_prefix
         FROM clinics`,
        );
        expect(clinic.rows).toEqual([
          {
            display_name: "Clínica Chang",
            cnpj: "51.534.778/0001-11",
            address_street: "Rua Roque Reinaldo",
            address_number: "11",
            address_neighborhood: "Ruy Falcão",
            address_cep: "45890000",
            address_uf: "BA",
            city: "Pau Brasil",
            verification_prefix: "CC",
          },
        ]);
      } finally {
        await client.end();
      }
    });
  },
);
