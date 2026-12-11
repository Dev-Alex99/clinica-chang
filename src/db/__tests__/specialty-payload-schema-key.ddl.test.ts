import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { DatabaseError, Pool } from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type { AppDatabase } from "@/db";
import * as schema from "@/db/schema";
import { specialties } from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import { LEGACY_CLINIC_ID } from "@/db/clinic-id";
import {
  PayloadSchemaDomainChangeError,
  SHIPPED_PAYLOAD_SCHEMAS,
  syncPayloadSchemas,
} from "@/db/seed-payload-schemas";
import { clinicSessionOptions } from "@/test/test-clinic";

const FOREIGN_KEY_VIOLATION = "23503";
const MIGRATIONS_DIR = resolve(process.cwd(), "drizzle");

function migrationStatements(): readonly string[] {
  const file = readdirSync(MIGRATIONS_DIR).find((name) =>
    name.endsWith("_specialty_payload_schema_key.sql"),
  );
  if (file === undefined) {
    throw new Error("Migration *_specialty_payload_schema_key.sql not found");
  }
  return readFileSync(resolve(MIGRATIONS_DIR, file), "utf8")
    .split("--> statement-breakpoint")
    .map((statement) => statement.trim())
    .filter((statement) => statement.length > 0);
}

describe("specialties.payload_schema_key (clinica_chang_test)", () => {
  let pool: Pool;
  let db: AppDatabase;
  const runSuffix = generateUuidV7().replace(/-/g, "").slice(-10);
  const createdIds: string[] = [];

  async function insertSpecialty(
    recordDomain: "MEDICAL" | "PSYCHOLOGY",
    payloadSchemaKey?: string,
  ): Promise<string> {
    const id = generateUuidV7();
    await db.insert(specialties).values({
      id,
      code: `PSK_${generateUuidV7().replace(/-/g, "").slice(-12)}`,
      namePt: `Especialidade ${runSuffix} ${id}`,
      recordDomain,
      ...(payloadSchemaKey === undefined ? {} : { payloadSchemaKey }),
    });
    createdIds.push(id);
    return id;
  }

  async function expectForeignKeyViolation(attempt: Promise<unknown>): Promise<void> {
    const error: unknown = await attempt.then(
      () => null,
      (rejection: unknown) => rejection,
    );
    const cause =
      error instanceof Error && error.cause instanceof DatabaseError ? error.cause : error;
    expect(cause).toBeInstanceOf(DatabaseError);
    expect(cause).toMatchObject({
      code: FOREIGN_KEY_VIOLATION,
      constraint: "fk_specialties_payload_schema",
    });
  }

  beforeAll(() => {
    pool = new Pool({
      connectionString: inject("testDatabaseUrl"),
      options: clinicSessionOptions(LEGACY_CLINIC_ID),
    });
    db = drizzle(pool, { schema });
  });

  afterAll(async () => {
    if (createdIds.length > 0) {
      await db.delete(specialties).where(inArray(specialties.id, createdIds));
    }
    await pool.end();
  });

  it("gives a medical specialty created without a form the Clínica Geral key", async () => {
    const id = await insertSpecialty("MEDICAL");

    const [row] = await db
      .select({ payloadSchemaKey: specialties.payloadSchemaKey })
      .from(specialties)
      .where(inArray(specialties.id, [id]));
    expect(row?.payloadSchemaKey).toBe("general_medicine_v1");
  });

  it("refuses a key that does not belong to the specialty's record domain", async () => {
    await expectForeignKeyViolation(insertSpecialty("MEDICAL", "psychology_v1"));
    await expectForeignKeyViolation(insertSpecialty("MEDICAL", "dermatology_v1"));
    await expectForeignKeyViolation(insertSpecialty("PSYCHOLOGY", "pediatrics_v1"));
    await expectForeignKeyViolation(insertSpecialty("PSYCHOLOGY", "general_medicine_v1"));
    await expectForeignKeyViolation(insertSpecialty("PSYCHOLOGY", "gynecology_obstetrics_v1"));
  });

  it("loads every shipped form key from the repository, psychology's under PSYCHOLOGY only", async () => {
    const { rows } = await pool.query<{ key: string; record_domain: string }>(
      'SELECT "key", "record_domain" FROM "payload_schemas" ORDER BY "key"',
    );
    expect(rows).toEqual([
      { key: "allergy_immunology_v1", record_domain: "MEDICAL" },
      { key: "general_medicine_v1", record_domain: "MEDICAL" },
      { key: "gynecology_obstetrics_v1", record_domain: "MEDICAL" },
      { key: "pediatrics_v1", record_domain: "MEDICAL" },
      { key: "psychology_v1", record_domain: "PSYCHOLOGY" },
      { key: "ultrasound_v1", record_domain: "MEDICAL" },
    ]);
  });

  it("accepts a new medical form once the sync ships its key, with no migration", async () => {
    const rolledBack = new Error("rollback");
    const outcome = await db
      .transaction(async (tx) => {
        await syncPayloadSchemas(tx, [
          ...SHIPPED_PAYLOAD_SCHEMAS,
          { key: "dermatology_v1", recordDomain: "MEDICAL" },
        ]);
        await tx.insert(specialties).values({
          code: `PSK_${generateUuidV7().replace(/-/g, "").slice(-12)}`,
          namePt: `Dermatologia ${runSuffix}`,
          recordDomain: "MEDICAL",
          payloadSchemaKey: "dermatology_v1",
        });
        throw rolledBack;
      })
      .catch((error: unknown) => error);
    expect(outcome).toBe(rolledBack);
  });

  it("never moves a shipped key to another record domain", async () => {
    const rolledBack = new Error("rollback");
    const outcome = await db
      .transaction(async (tx) => {
        await syncPayloadSchemas(tx, [{ key: "psychology_v1", recordDomain: "MEDICAL" }]);
        throw rolledBack;
      })
      .catch((error: unknown) => error);
    expect(outcome).toBeInstanceOf(PayloadSchemaDomainChangeError);
    await expectForeignKeyViolation(insertSpecialty("MEDICAL", "psychology_v1"));
  });

  it("syncs the same keys from two bootstraps at once", async () => {
    const results = await Promise.all([syncPayloadSchemas(db), syncPayloadSchemas(db)]);
    expect(results).toEqual([SHIPPED_PAYLOAD_SCHEMAS.length, SHIPPED_PAYLOAD_SCHEMAS.length]);
  });

  it("accepts the Ginecologia/Obstetrícia form for a medical specialty (spec 04, ticket 10)", async () => {
    const id = await insertSpecialty("MEDICAL", "gynecology_obstetrics_v1");

    const [row] = await db
      .select({ payloadSchemaKey: specialties.payloadSchemaKey })
      .from(specialties)
      .where(inArray(specialties.id, [id]));
    expect(row?.payloadSchemaKey).toBe("gynecology_obstetrics_v1");
  });

  it("backfills legacy specialties with no key before enforcing the CHECK", async () => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        'ALTER TABLE "specialties" DROP CONSTRAINT "fk_specialties_payload_schema"',
      );
      await client.query(
        'ALTER TABLE "specialties" ALTER COLUMN "payload_schema_key" DROP NOT NULL',
      );
      const medicalId = generateUuidV7();
      const psychologyId = generateUuidV7();
      await client.query(
        `INSERT INTO "specialties" ("id", "code", "name_pt", "record_domain", "payload_schema_key")
         VALUES ($1, $2, 'Ginecologia legada', 'MEDICAL', NULL), ($3, $4, 'Psicologia legada', 'PSYCHOLOGY', NULL)`,
        [medicalId, `LEG_MED_${runSuffix}`, psychologyId, `LEG_PSI_${runSuffix}`],
      );

      for (const statement of migrationStatements()) {
        await client.query(statement);
      }

      const { rows } = await client.query<{ id: string; payload_schema_key: string }>(
        'SELECT "id", "payload_schema_key" FROM "specialties" WHERE "id" = ANY($1)',
        [[medicalId, psychologyId]],
      );
      const keyById = new Map(rows.map((row) => [row.id, row.payload_schema_key]));
      expect(keyById.get(medicalId)).toBe("general_medicine_v1");
      expect(keyById.get(psychologyId)).toBe("psychology_v1");
      const { rows: unkeyed } = await client.query<{ count: string }>(
        `SELECT count(*) AS "count" FROM "specialties"
         WHERE "record_domain" = 'MEDICAL' AND "payload_schema_key" IS NULL`,
      );
      expect(unkeyed[0]?.count).toBe("0");
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  });
});
