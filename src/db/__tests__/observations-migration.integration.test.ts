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

/** Last migration before `vital_sign_measurements` became `observations` (spec 04, ticket 01). */
const BEFORE_OBSERVATIONS_TAG = "0048_clinical_template_shared_from";
const DUMMY_HASH =
  "scrypt$N=16384,r=8,p=1$00112233445566778899aabbccddeeff$00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";

const ids = {
  userId: generateUuidV7(),
  professionalId: generateUuidV7(),
  roomId: generateUuidV7(),
  specialtyId: generateUuidV7(),
  patientId: generateUuidV7(),
  encounterId: generateUuidV7(),
  triageId: generateUuidV7(),
  recordId: generateUuidV7(),
};

interface MeasurementSeed {
  readonly id: string;
  readonly code: string;
  readonly value: number | null;
  readonly unit: string;
  readonly measuredAt: string;
  readonly source: "TRIAGE" | "CONSULTATION";
  readonly supersedesId: string | null;
}

const triageHeartRate: MeasurementSeed = {
  id: generateUuidV7(),
  code: "HEART_RATE",
  value: 88,
  unit: "/min",
  measuredAt: "2026-11-20T11:00:00.000Z",
  source: "TRIAGE",
  supersedesId: null,
};

/** The heart rate cleared from the triage form: a retraction without value. */
const triageRetraction: MeasurementSeed = {
  id: generateUuidV7(),
  code: "HEART_RATE",
  value: null,
  unit: "/min",
  measuredAt: "2026-11-20T11:05:00.000Z",
  source: "TRIAGE",
  supersedesId: triageHeartRate.id,
};

const consultationRows: readonly MeasurementSeed[] = [
  { code: "BP_SYSTOLIC", value: 128, unit: "mm[Hg]" },
  { code: "TEMPERATURE", value: 36.5, unit: "Cel" },
  { code: "WEIGHT", value: 79.4, unit: "kg" },
  { code: "HEAD_CIRCUMFERENCE", value: 45.25, unit: "cm" },
].map((row) => ({
  ...row,
  id: generateUuidV7(),
  measuredAt: "2026-11-20T11:30:00.000Z",
  source: "CONSULTATION" as const,
  supersedesId: null,
}));

const SEEDED = [triageHeartRate, triageRetraction, ...consultationRows];

async function seedMeasurements(client: Client): Promise<void> {
  const clinic = LEGACY_CLINIC_ID;
  await client.query(
    `INSERT INTO users (id, email, password_hash, full_name) VALUES ($1, $2, $3, 'Dr. Observação')`,
    [ids.userId, `observations.${ids.userId}@clinicachang.local`, DUMMY_HASH],
  );
  await client.query(
    `INSERT INTO rooms (id, clinic_id, code, name_pt) VALUES ($1, $2, 'OBS-01', 'Consultório')`,
    [ids.roomId, clinic],
  );
  await client.query(
    `INSERT INTO specialties (id, clinic_id, code, name_pt, record_domain, payload_schema_key)
     VALUES ($1, $2, 'OBS_GENERAL', 'Clínica Geral', 'MEDICAL', 'general_medicine_v1')`,
    [ids.specialtyId, clinic],
  );
  await client.query(
    `INSERT INTO professionals (id, clinic_id, user_id, council_type, council_number, cbo_code, signature_title_pt)
     VALUES ($1, $2, $3, 'CRM', '76543', '225125', 'Médico')`,
    [ids.professionalId, clinic, ids.userId],
  );
  await client.query(
    `INSERT INTO patients (id, clinic_id, full_name, birth_date, biological_sex, phone, created_by)
     VALUES ($1, $2, 'Paciente Observação', '1975-03-10', 'MALE', '73999990002', $3)`,
    [ids.patientId, clinic, ids.userId],
  );
  await client.query(
    `INSERT INTO encounters (id, clinic_id, patient_id, professional_id, specialty_id, room_id, queue_number,
       checked_in_by, status)
     VALUES ($1, $2, $3, $4, $5, $6, 'O1', $7, 'FINISHED')`,
    [
      ids.encounterId,
      clinic,
      ids.patientId,
      ids.professionalId,
      ids.specialtyId,
      ids.roomId,
      ids.userId,
    ],
  );
  await client.query(
    `INSERT INTO encounter_triages (id, clinic_id, encounter_id, patient_id, chief_complaint, recorded_by_user_id)
     VALUES ($1, $2, $3, $4, 'Cefaleia', $5)`,
    [ids.triageId, clinic, ids.encounterId, ids.patientId, ids.userId],
  );
  await client.query(
    `INSERT INTO clinical_records (id, clinic_id, encounter_id, patient_id, professional_id, specialty_id,
       specialty_payload, schema_version, status)
     VALUES ($1, $2, $3, $4, $5, $6, '{"specialty":"CLINICA_GERAL","schemaVersion":1}'::jsonb,
       'general_medicine_v1', 'DRAFT')`,
    [ids.recordId, clinic, ids.encounterId, ids.patientId, ids.professionalId, ids.specialtyId],
  );
  for (const row of SEEDED) {
    const fromTriage = row.source === "TRIAGE";
    await client.query(
      `INSERT INTO vital_sign_measurements (id, clinic_id, patient_id, encounter_id, triage_id, clinical_record_id,
         code, value, unit, measured_at, source, recorded_by_user_id, supersedes_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
      [
        row.id,
        clinic,
        ids.patientId,
        ids.encounterId,
        fromTriage ? ids.triageId : null,
        fromTriage ? null : ids.recordId,
        row.code,
        row.value,
        row.unit,
        row.measuredAt,
        row.source,
        ids.userId,
        row.supersedesId,
      ],
    );
  }
}

describe("0049: vital_sign_measurements becomes observations (spec 04, ticket 01)", () => {
  let databaseUrl: string;
  let client: Client;

  beforeAll(async () => {
    databaseUrl = migrationDatabaseUrl(inject("testDatabaseUrl"), "observations");
    await databaseAtMigration(databaseUrl, BEFORE_OBSERVATIONS_TAG, seedMeasurements);
    await migrateToLatest(databaseUrl);
    client = new Client({ connectionString: databaseUrl });
    await client.connect();
  });

  afterAll(async () => {
    await client.end();
    await dropDatabase(databaseUrl);
  });

  it("keeps the id, code, value, measured_at, source and supersedes_id of every row", async () => {
    const result = await client.query<{
      id: string;
      code: string;
      value: string | null;
      unit: string;
      measured_at: Date;
      source: string;
      supersedes_id: string | null;
    }>(
      `SELECT id, code, value, unit, measured_at, source::text AS source, supersedes_id
       FROM observations WHERE patient_id = $1 ORDER BY id`,
      [ids.patientId],
    );

    expect(
      result.rows.map((row) => ({
        id: row.id,
        code: row.code,
        value: row.value === null ? null : Number(row.value),
        unit: row.unit,
        measuredAt: row.measured_at.toISOString(),
        source: row.source,
        supersedesId: row.supersedes_id,
      })),
    ).toEqual([...SEEDED].sort((a, b) => a.id.localeCompare(b.id)));
  });

  it("leaves no vital_sign_measurements table and no vital_sign_code type behind", async () => {
    const result = await client.query<{ table_name: string | null; type_name: string | null }>(
      `SELECT to_regclass('public.vital_sign_measurements')::text AS table_name,
              to_regtype('public.vital_sign_code')::text AS type_name`,
    );
    expect(result.rows[0]).toEqual({ table_name: null, type_name: null });
  });

  it("loads the ten VITAL codes into observation_codes, keeping their keys", async () => {
    const result = await client.query<{ code: string }>(
      "SELECT code FROM observation_codes WHERE category = 'VITAL' ORDER BY code",
    );
    expect(result.rows.map((row) => row.code)).toEqual([
      "BP_DIASTOLIC",
      "BP_SYSTOLIC",
      "CAPILLARY_GLUCOSE",
      "HEAD_CIRCUMFERENCE",
      "HEART_RATE",
      "HEIGHT",
      "RESPIRATORY_RATE",
      "SPO2",
      "TEMPERATURE",
      "WEIGHT",
    ]);
  });

  it("0056 loads the six Pediatria birth history codes without the bootstrap", async () => {
    const result = await client.query<{ code: string }>(
      "SELECT code FROM observation_codes WHERE category = 'HISTORY' AND code IN ('BIRTH_WEIGHT', 'BIRTH_GESTATIONAL_AGE_WEEKS', 'BIRTH_GESTATIONAL_AGE_DAYS', 'APGAR_1_MIN', 'APGAR_5_MIN', 'BIRTH_DELIVERY_TYPE') ORDER BY code",
    );
    expect(result.rows.map((row) => row.code)).toEqual([
      "APGAR_1_MIN",
      "APGAR_5_MIN",
      "BIRTH_DELIVERY_TYPE",
      "BIRTH_GESTATIONAL_AGE_DAYS",
      "BIRTH_GESTATIONAL_AGE_WEEKS",
      "BIRTH_WEIGHT",
    ]);
  });
});
