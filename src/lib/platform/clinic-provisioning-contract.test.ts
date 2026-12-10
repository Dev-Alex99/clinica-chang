import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import * as schema from "@/db/schema";
import { clinics } from "@/db/schema";
import { databaseAtMigration, dropDatabase, migrationDatabaseUrl } from "@/test/migration-database";
import { provisionClinic } from "./clinic-provisioning";

/** Last migration before the contract: the expand and every batch are in, the strict policies are not. */
const PRE_CONTRACT_TAG = "0030_clinic_configuration_membership";

describe("clinic provisioning before the multi-tenancy contract", () => {
  let databaseUrl: string;
  let pool: Pool;

  beforeAll(async () => {
    databaseUrl = migrationDatabaseUrl(inject("testDatabaseUrl"), "precontract_provisioning");
    await databaseAtMigration(databaseUrl, PRE_CONTRACT_TAG, async () => {});
    pool = new Pool({ connectionString: databaseUrl, max: 2 });
  }, 120_000);

  afterAll(async () => {
    await pool.end();
    await dropDatabase(databaseUrl);
  });

  it("refuses to create a clinic and says the contract must be deployed first", async () => {
    const owner = drizzle(pool, { schema });

    await expect(
      provisionClinic(owner, {
        slug: "clinica-precontrato",
        displayName: "Clínica Pré-contrato",
        legalName: "Clínica Pré-contrato Ltda",
        cnpj: "11.444.777/0001-61",
        cnes: "7654321",
        verificationPrefix: "PCT",
        source: "cli",
      }),
    ).rejects.toThrow(/contract migrations .* are not applied/);

    const rows = await owner.select({ slug: clinics.slug }).from(clinics);
    expect(rows.map((row) => row.slug)).not.toContain("clinica-precontrato");
  });
});
