import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { asPlatformDb } from "@/db";
import { LEGACY_CLINIC_ID } from "@/db/clinic-id";
import * as schema from "@/db/schema";
import { clinics, rooms, users } from "@/db/schema";
import { listUserClinics } from "@/lib/auth/clinic-membership";
import { dropDatabase, migrationDatabaseUrl } from "@/test/migration-database";
import { prepareTestDatabase } from "@/test/test-database";
import { DEMO_CLINIC_ID, MULTI_CLINIC_USER_EMAIL, seedDemoClinics } from "./seed-clinics";

/**
 * Runs on a database of its own: the seed writes fixed accounts and a doctor into clinic nº 1,
 * which the shared test database's older suites use for their own fixtures.
 */
describe("dev seed clinics", () => {
  let databaseUrl: string;
  let ownerPool: Pool;
  let appPool: Pool;

  beforeAll(async () => {
    databaseUrl = migrationDatabaseUrl(inject("testDatabaseUrl"), "seed_clinics");
    await dropDatabase(databaseUrl);
    await prepareTestDatabase(databaseUrl);
    ownerPool = new Pool({ connectionString: databaseUrl, max: 2 });
    appPool = new Pool({ connectionString: databaseUrl, max: 2, options: "-c role=clinica_chang_app" });
  }, 120_000);

  afterAll(async () => {
    await appPool.end();
    await ownerPool.end();
    await dropDatabase(databaseUrl);
  });

  it("leaves clinic nº 1 and a second demo clinic with the template, and one account working in both, on every run", async () => {
    const owner = drizzle(ownerPool, { schema });
    await seedDemoClinics(owner);
    await seedDemoClinics(owner);

    const all = await owner.select({ id: clinics.id, status: clinics.status }).from(clinics);
    expect(all.sort((left, right) => left.id.localeCompare(right.id))).toEqual([
      { id: LEGACY_CLINIC_ID, status: "ACTIVE" },
      { id: DEMO_CLINIC_ID, status: "ACTIVE" },
    ]);
    for (const clinicId of [LEGACY_CLINIC_ID, DEMO_CLINIC_ID]) {
      const clinicRooms = await owner.select({ code: rooms.code }).from(rooms).where(eq(rooms.clinicId, clinicId));
      expect(clinicRooms).toHaveLength(4);
    }

    const [account] = await owner.select({ id: users.id }).from(users).where(eq(users.email, MULTI_CLINIC_USER_EMAIL));
    const memberships = await listUserClinics(asPlatformDb(drizzle(appPool, { schema })), account?.id ?? "");
    expect(memberships.map((membership) => membership.clinicId).sort()).toEqual([LEGACY_CLINIC_ID, DEMO_CLINIC_ID]);
  });
});
