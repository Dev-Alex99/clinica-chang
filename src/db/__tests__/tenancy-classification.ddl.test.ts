import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { findTenancyViolations } from "@/test/tenancy-classification";

describe("table tenancy classification (clinica_chang_test)", () => {
  let pool: Pool;

  beforeAll(() => {
    pool = new Pool({ connectionString: inject("testDatabaseUrl") });
  });

  afterAll(async () => {
    await pool.end();
  });

  it("classifies every table of the public schema with no violations", async () => {
    const client = await pool.connect();
    try {
      expect(await findTenancyViolations(client)).toEqual([]);
    } finally {
      client.release();
    }
  });

  it("rejects a new clinic table created without clinic_id, RLS or the canonical policies", async () => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("CREATE TABLE tenancy_probe_bare (id uuid PRIMARY KEY, note text)");

      const violations = await findTenancyViolations(client);

      expect(violations.filter((violation) => violation.table === "tenancy_probe_bare")).toEqual([
        { table: "tenancy_probe_bare", problem: "missing clinic_id column" },
        { table: "tenancy_probe_bare", problem: "row-level security is disabled" },
        {
          table: "tenancy_probe_bare",
          problem: "row-level security is not forced on the table owner",
        },
        { table: "tenancy_probe_bare", problem: "missing restrictive policy tenant_isolation" },
        { table: "tenancy_probe_bare", problem: "missing permissive policy tenant_rows" },
      ]);
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  });

  it("rejects a clinic_id with the wrong default or a policy with non-canonical text", async () => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        "CREATE TABLE tenancy_probe_drift (id uuid PRIMARY KEY, clinic_id uuid NOT NULL REFERENCES clinics(id))",
      );
      await client.query("ALTER TABLE tenancy_probe_drift ENABLE ROW LEVEL SECURITY");
      await client.query("ALTER TABLE tenancy_probe_drift FORCE ROW LEVEL SECURITY");
      await client.query(
        "CREATE POLICY tenant_isolation ON tenancy_probe_drift AS RESTRICTIVE USING (clinic_id IS NOT NULL)",
      );
      await client.query(
        "CREATE POLICY tenant_rows ON tenancy_probe_drift USING (true) WITH CHECK (true)",
      );

      const problems = (await findTenancyViolations(client))
        .filter((violation) => violation.table === "tenancy_probe_drift")
        .map((violation) => violation.problem);

      expect(problems).toEqual([
        "clinic_id default is not the canonical tenant default",
        "policy tenant_isolation does not use the canonical expression",
      ]);
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  });

  it("accepts a new clinic table declared like tenantColumn() and passed to enable_tenant_isolation", async () => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        `CREATE TABLE tenancy_probe_ok (
           id uuid PRIMARY KEY,
           clinic_id uuid NOT NULL DEFAULT app_current_clinic_id() REFERENCES clinics(id),
           patient_id uuid NOT NULL,
           FOREIGN KEY (clinic_id, patient_id) REFERENCES patients(clinic_id, id)
         )`,
      );
      await client.query("CALL enable_tenant_isolation('tenancy_probe_ok')");

      const violations = await findTenancyViolations(client);

      expect(violations.filter((violation) => violation.table === "tenancy_probe_ok")).toEqual([]);
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  });

  it("rejects a reference between clinic tables that does not pair clinic_id", async () => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        `CREATE TABLE tenancy_probe_loose_fk (
           id uuid PRIMARY KEY,
           clinic_id uuid NOT NULL DEFAULT app_current_clinic_id() REFERENCES clinics(id),
           patient_id uuid NOT NULL CONSTRAINT tenancy_probe_loose_fk_patient REFERENCES patients(id)
         )`,
      );
      await client.query("CALL enable_tenant_isolation('tenancy_probe_loose_fk')");

      const problems = (await findTenancyViolations(client))
        .filter((violation) => violation.table === "tenancy_probe_loose_fk")
        .map((violation) => violation.problem);

      expect(problems).toEqual([
        "foreign key tenancy_probe_loose_fk_patient to patients does not pair clinic_id",
      ]);
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  });
});
