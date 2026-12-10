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

/** Last migration before identity across clinics (spec 02, ticket 02). */
const BEFORE_IDENTITY_TAG = "0020_tenant_rls";
const DUMMY_HASH =
  "scrypt$N=16384,r=8,p=1$00112233445566778899aabbccddeeff$00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";

describe("identity membership migration (sessions and per-clinic identity uniques)", () => {
  let databaseUrl: string;
  const userId = generateUuidV7();
  const liveSessionId = generateUuidV7();
  const revokedSessionId = generateUuidV7();
  const expiredSessionId = generateUuidV7();

  beforeAll(async () => {
    databaseUrl = migrationDatabaseUrl(inject("testDatabaseUrl"), "identity_membership");
    await databaseAtMigration(databaseUrl, BEFORE_IDENTITY_TAG, async (client) => {
      await client.query(
        `INSERT INTO users (id, email, password_hash, full_name)
         VALUES ($1, 'identity.doctor@clinicachang.local', $2, 'Dra. Identidade')`,
        [userId, DUMMY_HASH],
      );
      await client.query(
        `INSERT INTO sessions (id, user_id, token_hash, expires_at, revoked_at) VALUES
           ($1, $4, repeat('a', 64), now() + interval '1 hour', NULL),
           ($2, $4, repeat('b', 64), now() + interval '1 hour', now()),
           ($3, $4, repeat('c', 64), now() - interval '1 hour', NULL)`,
        [liveSessionId, revokedSessionId, expiredSessionId, userId],
      );
    });
    await migrateToLatest(databaseUrl);
  });

  afterAll(async () => {
    await dropDatabase(databaseUrl);
  });

  async function withClient<T>(operation: (client: Client) => Promise<T>): Promise<T> {
    const client = new Client({ connectionString: databaseUrl });
    await client.connect();
    try {
      return await operation(client);
    } finally {
      await client.end();
    }
  }

  it("keeps the sessions that were alive working in clinic nº 1, and only those", async () => {
    const rows = await withClient(async (client) => {
      const result = await client.query<{ id: string; active_clinic_id: string | null }>(
        "SELECT id, active_clinic_id FROM sessions WHERE user_id = $1",
        [userId],
      );
      return new Map(result.rows.map((row) => [row.id, row.active_clinic_id]));
    });

    expect(rows.get(liveSessionId)).toBe(LEGACY_CLINIC_ID);
    expect(rows.get(revokedSessionId)).toBeNull();
    expect(rows.get(expiredSessionId)).toBeNull();
  });

  it("lets one account hold the same role and council registration in two clinics", async () => {
    const secondClinicId = generateUuidV7();
    const memberships = await withClient(async (client) => {
      await client.query(
        `INSERT INTO clinics (id, slug, display_name, legal_name, verification_prefix)
         VALUES ($1, 'identity-second', 'Segunda Clínica', 'Segunda Clínica Ltda', 'IDSC')`,
        [secondClinicId],
      );
      for (const clinicId of [LEGACY_CLINIC_ID, secondClinicId]) {
        await client.query("INSERT INTO user_roles (id, clinic_id, user_id, role) VALUES ($1, $2, $3, 'DOCTOR')", [
          generateUuidV7(),
          clinicId,
          userId,
        ]);
        await client.query(
          `INSERT INTO professionals (id, clinic_id, user_id, council_type, council_number, cbo_code, signature_title_pt)
           VALUES ($1, $2, $3, 'CRM', '12345', '225125', 'Dra. Identidade')`,
          [generateUuidV7(), clinicId, userId],
        );
      }
      // The application role reaches the memberships only through the SECURITY DEFINER function.
      await client.query("SET ROLE clinica_chang_app");
      const result = await client.query<{ clinic_id: string }>("SELECT clinic_id FROM list_user_clinics($1)", [
        userId,
      ]);
      return result.rows.map((row) => row.clinic_id).sort();
    });

    expect(memberships).toEqual([LEGACY_CLINIC_ID, secondClinicId].sort());
  });
});
