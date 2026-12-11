import { Client } from "pg";
import { afterAll, describe, expect, inject, it } from "vitest";
import { findAppRolePrivilegeDrift } from "@/test/app-role-privileges";
import {
  findDefinerOwnershipViolations,
  findObjectsNotOwnedByOwner,
  runOwnerAdoption,
} from "@/test/database-owner";
import {
  dropDatabase,
  migrateToLatest,
  MIGRATION_TEST_TIMEOUT_MS,
  migrationDatabaseUrl,
  superuserDatabaseAtMigration,
} from "@/test/migration-database";

/**
 * An instance deployed before ticket 13: a superuser applied its migrations and owns its objects.
 * The operator runs `docker/postgres/adopt-owner-role.sql` (docs/09) as that superuser, and from
 * then on the schema owner applies the remaining migrations.
 */
describe(
  "adopting the schema owner role on an already deployed instance (docs/09)",
  { timeout: MIGRATION_TEST_TIMEOUT_MS },
  () => {
    const databaseUrl = migrationDatabaseUrl(inject("testDatabaseUrl"), "owner_adoption");

    afterAll(async () => {
      await dropDatabase(databaseUrl);
    }, MIGRATION_TEST_TIMEOUT_MS);

    async function onDatabase<T>(operation: (client: Client) => Promise<T>): Promise<T> {
      const client = new Client({ connectionString: databaseUrl });
      await client.connect();
      try {
        return await operation(client);
      } finally {
        await client.end();
      }
    }

    it.each([
      ["before the app role existed", "0006_schedule_blocks_and_tcle"],
      ["with the app role's default privileges granted by the superuser", "0032_tenant_strict_rls"],
    ])(
      "hands every object to the owner, which then applies the remaining migrations (%s)",
      async (_label, tag) => {
        await superuserDatabaseAtMigration(databaseUrl, tag);

        await onDatabase(runOwnerAdoption);
        await migrateToLatest(databaseUrl);

        await onDatabase(async (client) => {
          expect(await findObjectsNotOwnedByOwner(client)).toEqual([]);
          expect(await findDefinerOwnershipViolations(client)).toEqual([]);
          expect(await findAppRolePrivilegeDrift(client)).toEqual([]);
        });
      },
    );

    it("can run again without changing anything", async () => {
      await superuserDatabaseAtMigration(databaseUrl, "0032_tenant_strict_rls");
      await onDatabase(runOwnerAdoption);
      await onDatabase(runOwnerAdoption);
      await migrateToLatest(databaseUrl);

      await onDatabase(async (client) => {
        expect(await findObjectsNotOwnedByOwner(client)).toEqual([]);
        expect(await findAppRolePrivilegeDrift(client)).toEqual([]);
      });
    });
  },
);
