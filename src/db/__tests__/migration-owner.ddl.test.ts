import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import {
  findDefinerOwnershipViolations,
  findObjectsNotOwnedByOwner,
  OWNER_ROLE,
} from "@/test/database-owner";

interface RoleRow {
  readonly rolname: string;
  readonly rolsuper: boolean;
  readonly rolbypassrls: boolean;
}

describe("schema owner role (spec 02, ticket 13)", () => {
  let pool: Pool;

  beforeAll(() => {
    pool = new Pool({ connectionString: inject("testDatabaseUrl"), max: 2 });
  });

  afterAll(async () => {
    await pool.end();
  });

  it("applies the migrations as clinica_chang_owner, which bypasses RLS without being a superuser", async () => {
    const { rows } = await pool.query<RoleRow>(
      `SELECT r.rolname, r.rolsuper, r.rolbypassrls
       FROM pg_class c JOIN pg_roles r ON r.oid = c.relowner
       WHERE c.oid IN ('drizzle.__drizzle_migrations'::regclass, 'public.clinics'::regclass)
       ORDER BY c.relname`,
    );

    expect(rows).toEqual([
      { rolname: OWNER_ROLE, rolsuper: false, rolbypassrls: true },
      { rolname: OWNER_ROLE, rolsuper: false, rolbypassrls: true },
    ]);
    const client = await pool.connect();
    try {
      expect(await findObjectsNotOwnedByOwner(client)).toEqual([]);
    } finally {
      client.release();
    }
  });

  it("owns every SECURITY DEFINER routine with a role that has BYPASSRLS and is not a superuser", async () => {
    const client = await pool.connect();
    try {
      expect(await findDefinerOwnershipViolations(client)).toEqual([]);
    } finally {
      client.release();
    }
  });

  it("names a SECURITY DEFINER routine whose owner lacks BYPASSRLS or is a superuser", async () => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("CREATE ROLE definer_probe_plain NOLOGIN NOSUPERUSER NOBYPASSRLS");
      await client.query("CREATE ROLE definer_probe_super NOLOGIN SUPERUSER NOBYPASSRLS");
      await client.query(
        "CREATE FUNCTION definer_probe_a() RETURNS int LANGUAGE sql SECURITY DEFINER AS 'SELECT 1'",
      );
      await client.query(
        "CREATE FUNCTION definer_probe_b() RETURNS int LANGUAGE sql SECURITY DEFINER AS 'SELECT 2'",
      );
      await client.query("ALTER FUNCTION definer_probe_a() OWNER TO definer_probe_plain");
      await client.query("ALTER FUNCTION definer_probe_b() OWNER TO definer_probe_super");

      expect(await findDefinerOwnershipViolations(client)).toEqual([
        {
          routine: "definer_probe_a()",
          owner: "definer_probe_plain",
          problem: "owner lacks BYPASSRLS",
        },
        {
          routine: "definer_probe_b()",
          owner: "definer_probe_super",
          problem: "owner is a superuser",
        },
      ]);
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  });
});
