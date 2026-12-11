import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { LEGACY_CLINIC_ID } from "@/db/clinic-id";
import { generateUuidV7 } from "@/db/uuid";
import {
  databaseAtMigration,
  dropDatabase,
  migrateToLatest,
  migrationDatabaseUrl,
} from "@/test/migration-database";

/** Last migration before 0047: a record signed before the consultation started left its triage open. */
const BEFORE_TAG = "0046_document_issuance_requests";
const DUMMY_HASH =
  "scrypt$N=16384,r=8,p=1$00112233445566778899aabbccddeeff$00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";
const SIGNED_AT = "2026-12-01T12:00:00.000Z";
const STARTED_AT = "2026-12-01T11:00:00.000Z";

const ids = {
  userId: generateUuidV7(),
  professionalId: generateUuidV7(),
  roomId: generateUuidV7(),
  specialtyId: generateUuidV7(),
  patientId: generateUuidV7(),
  signedOpenTriage: generateUuidV7(),
  draftOpenTriage: generateUuidV7(),
  signedLockedTriage: generateUuidV7(),
};

async function seed(client: Client): Promise<void> {
  const clinic = LEGACY_CLINIC_ID;
  await client.query(
    `INSERT INTO users (id, email, password_hash, full_name) VALUES ($1, $2, $3, 'Dr. Triagem')`,
    [ids.userId, `triage-lock.${ids.userId}@clinicachang.local`, DUMMY_HASH],
  );
  await client.query(
    `INSERT INTO rooms (id, clinic_id, code, name_pt) VALUES ($1, $2, 'TRL-01', 'Consultório')`,
    [ids.roomId, clinic],
  );
  await client.query(
    `INSERT INTO specialties (id, clinic_id, code, name_pt, record_domain, payload_schema_key)
     VALUES ($1, $2, 'TRL_GENERAL', 'Clínica Geral', 'MEDICAL', 'general_medicine_v1')`,
    [ids.specialtyId, clinic],
  );
  await client.query(
    `INSERT INTO professionals (id, clinic_id, user_id, council_type, council_number, cbo_code, signature_title_pt)
     VALUES ($1, $2, $3, 'CRM', '65432', '225125', 'Médico')`,
    [ids.professionalId, clinic, ids.userId],
  );
  await client.query(
    `INSERT INTO patients (id, clinic_id, full_name, birth_date, biological_sex, phone, created_by)
     VALUES ($1, $2, 'Paciente Triagem', '1980-01-01', 'FEMALE', '73999990001', $3)`,
    [ids.patientId, clinic, ids.userId],
  );

  const cases = [
    { encounterId: ids.signedOpenTriage, status: "SIGNED", lockedAt: null },
    { encounterId: ids.draftOpenTriage, status: "DRAFT", lockedAt: null },
    { encounterId: ids.signedLockedTriage, status: "SIGNED", lockedAt: STARTED_AT },
  ] as const;
  for (const [index, item] of cases.entries()) {
    await client.query(
      `INSERT INTO encounters (id, clinic_id, patient_id, professional_id, specialty_id, room_id, queue_number,
         checked_in_by, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'CALLED')`,
      [
        item.encounterId,
        clinic,
        ids.patientId,
        ids.professionalId,
        ids.specialtyId,
        ids.roomId,
        `T${index}`,
        ids.userId,
      ],
    );
    await client.query(
      `INSERT INTO encounter_triages (id, clinic_id, encounter_id, patient_id, chief_complaint, recorded_by_user_id, locked_at)
       VALUES ($1, $2, $3, $4, 'Cefaleia', $5, $6)`,
      [generateUuidV7(), clinic, item.encounterId, ids.patientId, ids.userId, item.lockedAt],
    );
    const signed = item.status === "SIGNED";
    await client.query(
      `INSERT INTO clinical_records (id, clinic_id, encounter_id, patient_id, professional_id, specialty_id,
         specialty_payload, schema_version, status, signed_at, content_hash)
       VALUES ($1, $2, $3, $4, $5, $6, '{"specialty":"CLINICA_GERAL","schemaVersion":1}'::jsonb,
         'general_medicine_v1', $7, CASE WHEN $8 THEN $9::timestamptz END, CASE WHEN $8 THEN repeat('a', 64) END)`,
      [
        generateUuidV7(),
        clinic,
        item.encounterId,
        ids.patientId,
        ids.professionalId,
        ids.specialtyId,
        item.status,
        signed,
        SIGNED_AT,
      ],
    );
  }
}

describe("0047: freezing the triage of an already signed record (review I4)", () => {
  let databaseUrl: string;
  let client: Client;

  beforeAll(async () => {
    databaseUrl = migrationDatabaseUrl(inject("testDatabaseUrl"), "lock_triages_of_signed");
    await databaseAtMigration(databaseUrl, BEFORE_TAG, seed);
    await migrateToLatest(databaseUrl);
    client = new Client({ connectionString: databaseUrl });
    await client.connect();
  });

  afterAll(async () => {
    await client.end();
    await dropDatabase(databaseUrl);
  });

  async function lockedAtOf(encounterId: string): Promise<string | null> {
    const result = await client.query<{ locked_at: Date | null }>(
      "SELECT locked_at FROM encounter_triages WHERE encounter_id = $1",
      [encounterId],
    );
    return result.rows[0]?.locked_at?.toISOString() ?? null;
  }

  it("locks the open triage of a signed record as of its signature", async () => {
    expect(await lockedAtOf(ids.signedOpenTriage)).toBe(SIGNED_AT);
  });

  it("leaves the triage of a draft open and an already locked one as it was", async () => {
    expect(await lockedAtOf(ids.draftOpenTriage)).toBeNull();
    expect(await lockedAtOf(ids.signedLockedTriage)).toBe(STARTED_AT);
  });
});
