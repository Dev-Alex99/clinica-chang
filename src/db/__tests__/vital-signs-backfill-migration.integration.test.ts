import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { LEGACY_CLINIC_ID } from "@/db/clinic-id";
import { generateUuidV7 } from "@/db/uuid";
import { VITAL_SIGN_CODES } from "@/lib/clinical/vital-sign-codes";
import {
  databaseAtMigration,
  dropDatabase,
  migrateToLatest,
  migrationDatabaseUrl,
} from "@/test/migration-database";

/** Last migration before `vital_sign_measurements`: production signed records hold only the JSONB snapshot. */
const BEFORE_MEASUREMENTS_TAG = "0037_clinical_templates_v2";
const DUMMY_HASH =
  "scrypt$N=16384,r=8,p=1$00112233445566778899aabbccddeeff$00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";

/** The dev seed's signed Clínica Geral record of Marcos Vinícius (`src/db/seed.ts`). */
const MARCOS_VITALS = {
  bpSystolic: 128,
  bpDiastolic: 82,
  heartRate: 72,
  temperatureC: 36.5,
  spo2: 98,
  weightKg: 79.4,
  heightCm: 176,
};

const ids = {
  userId: generateUuidV7(),
  professionalId: generateUuidV7(),
  roomId: generateUuidV7(),
  specialtyId: generateUuidV7(),
  patientId: generateUuidV7(),
  /** Signed, `vital_signs` filled (as the seed writes it). */
  signedWithSnapshot: generateUuidV7(),
  /** Signed before `vital_signs` was written: only the payload's `vitals`. */
  signedPayloadOnly: generateUuidV7(),
  /** Signed without any vital sign. */
  signedWithoutVitals: generateUuidV7(),
  draft: generateUuidV7(),
};

async function seedSignedRecords(client: Client): Promise<void> {
  const clinic = LEGACY_CLINIC_ID;
  await client.query(
    `INSERT INTO users (id, email, password_hash, full_name) VALUES ($1, $2, $3, 'Dr. Carlos Demo')`,
    [ids.userId, `backfill.${ids.userId}@clinicachang.local`, DUMMY_HASH],
  );
  await client.query(
    `INSERT INTO rooms (id, clinic_id, code, name_pt) VALUES ($1, $2, 'BKF-01', 'Consultório')`,
    [ids.roomId, clinic],
  );
  await client.query(
    `INSERT INTO specialties (id, clinic_id, code, name_pt, record_domain, payload_schema_key)
     VALUES ($1, $2, 'BKF_GENERAL', 'Clínica Geral', 'MEDICAL', 'general_medicine_v1')`,
    [ids.specialtyId, clinic],
  );
  await client.query(
    `INSERT INTO professionals (id, clinic_id, user_id, council_type, council_number, cbo_code, signature_title_pt)
     VALUES ($1, $2, $3, 'CRM', '54321', '225125', 'Médico')`,
    [ids.professionalId, clinic, ids.userId],
  );
  await client.query(
    `INSERT INTO patients (id, clinic_id, full_name, birth_date, biological_sex, phone, created_by)
     VALUES ($1, $2, 'Marcos Vinícius Demo', '1975-03-10', 'MALE', '73999990000', $3)`,
    [ids.patientId, clinic, ids.userId],
  );

  const records: ReadonlyArray<{
    readonly id: string;
    readonly status: "SIGNED" | "DRAFT";
    readonly vitalSigns: Record<string, unknown> | null;
    readonly payload: Record<string, unknown>;
  }> = [
    {
      id: ids.signedWithSnapshot,
      status: "SIGNED",
      vitalSigns: MARCOS_VITALS,
      payload: {
        specialty: "CLINICA_GERAL",
        schemaVersion: 1,
        vitals: MARCOS_VITALS,
        followUpDays: 90,
      },
    },
    {
      id: ids.signedPayloadOnly,
      status: "SIGNED",
      vitalSigns: null,
      // A weight outside the range and a heart rate typed as text are left out.
      payload: {
        specialty: "CLINICA_GERAL",
        schemaVersion: 1,
        vitals: { bpSystolic: 140, bpDiastolic: 90, weightKg: 0.1, heartRate: "80" },
      },
    },
    {
      id: ids.signedWithoutVitals,
      status: "SIGNED",
      vitalSigns: null,
      payload: { specialty: "CLINICA_GERAL", schemaVersion: 1 },
    },
    {
      id: ids.draft,
      status: "DRAFT",
      vitalSigns: { bpSystolic: 150 },
      payload: { specialty: "CLINICA_GERAL", schemaVersion: 1, vitals: { bpSystolic: 150 } },
    },
  ];
  for (const [index, record] of records.entries()) {
    const encounterId = generateUuidV7();
    await client.query(
      `INSERT INTO encounters (id, clinic_id, patient_id, professional_id, specialty_id, room_id, queue_number,
         checked_in_by, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'FINISHED')`,
      [
        encounterId,
        clinic,
        ids.patientId,
        ids.professionalId,
        ids.specialtyId,
        ids.roomId,
        `B${index}`,
        ids.userId,
      ],
    );
    const signed = record.status === "SIGNED";
    await client.query(
      `INSERT INTO clinical_records (id, clinic_id, encounter_id, patient_id, professional_id, specialty_id,
         vital_signs, specialty_payload, schema_version, status, signed_at, content_hash)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, 'general_medicine_v1', $9,
         CASE WHEN $10 THEN timestamptz '2026-11-20 11:30:00+00' END, CASE WHEN $10 THEN repeat($11, 64) END)`,
      [
        record.id,
        clinic,
        encounterId,
        ids.patientId,
        ids.professionalId,
        ids.specialtyId,
        record.vitalSigns === null ? null : JSON.stringify(record.vitalSigns),
        JSON.stringify(record.payload),
        record.status,
        signed,
        String(index),
      ],
    );
  }
}

/** Physical version and hash of each prontuário: an UPDATE would write a new xmin/ctid. */
async function recordVersions(client: Client): Promise<string[]> {
  const result = await client.query<{ version: string }>(
    `SELECT id || ':' || xmin::text || '/' || ctid::text || ':' || coalesce(content_hash, '-') || ':' || updated_at::text
       AS version
     FROM clinical_records WHERE patient_id = $1 ORDER BY id`,
    [ids.patientId],
  );
  return result.rows.map((row) => row.version);
}

describe("backfill of vital_sign_measurements from the signed prontuários (spec 03, ticket 05)", () => {
  let databaseUrl: string;
  let versionsBefore: string[] = [];
  let client: Client;

  beforeAll(async () => {
    databaseUrl = migrationDatabaseUrl(inject("testDatabaseUrl"), "vital_signs_backfill");
    await databaseAtMigration(databaseUrl, BEFORE_MEASUREMENTS_TAG, async (seedClient) => {
      await seedSignedRecords(seedClient);
      versionsBefore = await recordVersions(seedClient);
    });
    await migrateToLatest(databaseUrl);
    client = new Client({ connectionString: databaseUrl });
    await client.connect();
  });

  afterAll(async () => {
    await client.end();
    await dropDatabase(databaseUrl);
  });

  it("never updates a signed prontuário: its row version and content_hash are unchanged", async () => {
    expect(versionsBefore).toHaveLength(4);
    expect(await recordVersions(client)).toEqual(versionsBefore);
  });

  it("writes one CONSULTATION row per valid value of each signed prontuário, and none for a draft", async () => {
    const result = await client.query<{
      clinical_record_id: string;
      code: string;
      value: string;
      unit: string;
      source: string;
      measured_at: Date;
      recorded_by_user_id: string;
      clinic_id: string;
    }>(
      `SELECT clinical_record_id, code::text, value::text, unit, source::text, measured_at, recorded_by_user_id, clinic_id
       FROM observations m WHERE patient_id = $1 ORDER BY m.clinical_record_id = $2 DESC, array_position($3::varchar[], m.code)`,
      [ids.patientId, ids.signedWithSnapshot, [...VITAL_SIGN_CODES]],
    );
    const rows = result.rows.map(
      (row) =>
        `${row.clinical_record_id === ids.signedWithSnapshot ? "seed" : "payload"} ${row.code}=${row.value} ${row.unit}`,
    );

    expect(rows).toEqual([
      "seed BP_SYSTOLIC=128.00 mm[Hg]",
      "seed BP_DIASTOLIC=82.00 mm[Hg]",
      "seed HEART_RATE=72.00 /min",
      "seed TEMPERATURE=36.50 Cel",
      "seed SPO2=98.00 %",
      "seed WEIGHT=79.40 kg",
      "seed HEIGHT=176.00 cm",
      "payload BP_SYSTOLIC=140.00 mm[Hg]",
      "payload BP_DIASTOLIC=90.00 mm[Hg]",
    ]);
    for (const row of result.rows) {
      expect(row.source).toBe("CONSULTATION");
      expect(row.measured_at.toISOString()).toBe("2026-11-20T11:30:00.000Z");
      expect(row.recorded_by_user_id).toBe(ids.userId);
      expect(row.clinic_id).toBe(LEGACY_CLINIC_ID);
    }
  });
});
