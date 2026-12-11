import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { LEGACY_CLINIC_ID } from "@/db/clinic-id";
import { generateUuidV7 } from "@/db/uuid";
import { OBSERVATION_CODE_SEEDS } from "@/lib/clinical/observation-codes";
import {
  databaseAtMigration,
  dropDatabase,
  migrateToLatest,
  migrationDatabaseUrl,
} from "@/test/migration-database";

/** Last migration before 0050: allergies had no verification. */
const BEFORE_TAG = "0049_observations";
const DUMMY_HASH =
  "scrypt$N=16384,r=8,p=1$00112233445566778899aabbccddeeff$00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";

const ids = {
  userId: generateUuidV7(),
  professionalId: generateUuidV7(),
  patientId: generateUuidV7(),
  activeAllergy: generateUuidV7(),
  resolvedAllergy: generateUuidV7(),
};

async function seed(client: Client): Promise<void> {
  const clinic = LEGACY_CLINIC_ID;
  await client.query(
    `INSERT INTO users (id, email, password_hash, full_name) VALUES ($1, $2, $3, 'Dra. Alergia')`,
    [ids.userId, `allergy-verification.${ids.userId}@clinicachang.local`, DUMMY_HASH],
  );
  await client.query(
    `INSERT INTO professionals (id, clinic_id, user_id, council_type, council_number, cbo_code, signature_title_pt)
     VALUES ($1, $2, $3, 'CRM', '76543', '225110', 'Médica')`,
    [ids.professionalId, clinic, ids.userId],
  );
  await client.query(
    `INSERT INTO patients (id, clinic_id, full_name, birth_date, biological_sex, phone, created_by)
     VALUES ($1, $2, 'Paciente Alergia', '1985-01-01', 'FEMALE', '73999990002', $3)`,
    [ids.patientId, clinic, ids.userId],
  );
  for (const [id, status] of [
    [ids.activeAllergy, "ACTIVE"],
    [ids.resolvedAllergy, "RESOLVED"],
  ] as const) {
    await client.query(
      `INSERT INTO patient_allergies (id, clinic_id, patient_id, category, substance, severity, status, recorded_by)
       VALUES ($1, $2, $3, 'MEDICATION', 'Dipirona', 'SEVERE', $4, $5)`,
      [id, clinic, ids.patientId, status, ids.professionalId],
    );
  }
}

describe("0050: allergy verification, the insect category and the prick wheal code (spec 04, D7)", () => {
  let databaseUrl: string;
  let client: Client;

  beforeAll(async () => {
    databaseUrl = migrationDatabaseUrl(inject("testDatabaseUrl"), "allergy_verification");
    await databaseAtMigration(databaseUrl, BEFORE_TAG, seed);
    await migrateToLatest(databaseUrl);
    client = new Client({ connectionString: databaseUrl });
    await client.connect();
  });

  afterAll(async () => {
    await client.end();
    await dropDatabase(databaseUrl);
  });

  it("keeps every existing allergy CONFIRMED", async () => {
    const result = await client.query<{ id: string; verification: string }>(
      "SELECT id, verification FROM patient_allergies WHERE patient_id = $1 ORDER BY id",
      [ids.patientId],
    );
    expect(result.rows).toEqual(
      [ids.activeAllergy, ids.resolvedAllergy]
        .sort()
        .map((id) => ({ id, verification: "CONFIRMED" })),
    );
  });

  it("adds the insect category before OTHER", async () => {
    const result = await client.query<{ labels: string[] }>(
      "SELECT enum_range(NULL::allergy_category)::text[] AS labels",
    );
    expect(result.rows[0]?.labels).toEqual([
      "MEDICATION",
      "FOOD",
      "ENVIRONMENTAL",
      "LATEX",
      "CONTRAST",
      "INSECT",
      "OTHER",
    ]);
  });

  it("ships the PRICK_WHEAL_MM code as the repository declares it", async () => {
    const seedRow = OBSERVATION_CODE_SEEDS.find((code) => code.code === "PRICK_WHEAL_MM");
    const result = await client.query<{
      display_pt: string;
      category: string;
      value_type: string;
      ucum: string;
      decimals: number;
      min_plausible: string;
      max_plausible: string;
    }>(
      `SELECT display_pt, category, value_type, ucum, decimals, min_plausible, max_plausible
       FROM observation_codes WHERE code = 'PRICK_WHEAL_MM'`,
    );
    const row = result.rows[0];
    expect(
      row && {
        displayPt: row.display_pt,
        category: row.category,
        valueType: row.value_type,
        ucum: row.ucum,
        decimals: row.decimals,
        minPlausible: Number(row.min_plausible),
        maxPlausible: Number(row.max_plausible),
      },
    ).toEqual({
      displayPt: seedRow?.displayPt,
      category: seedRow?.category,
      valueType: seedRow?.valueType,
      ucum: seedRow?.ucum,
      decimals: seedRow?.decimals,
      minPlausible: seedRow?.minPlausible,
      maxPlausible: seedRow?.maxPlausible,
    });
  });
});
