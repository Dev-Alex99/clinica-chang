import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { z } from "zod";

// pg_dump writes every script with `search_path = ''`, so a SQL function that a restore evaluates
// (a generated column, an index expression, a CHECK) must name the other functions it calls with
// their schema. The restore drill of 2026-12-12 (10/02) failed on cid10_codes for that reason.

const functionRow = z.object({
  name: z.string(),
  body: z.string(),
  hasSearchPath: z.boolean(),
});

let pool: Pool;

beforeAll(() => {
  pool = new Pool({ connectionString: inject("testDatabaseUrl"), max: 1 });
});

afterAll(async () => {
  await pool.end();
});

async function underEmptySearchPath(query: string): Promise<unknown> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL search_path = ''");
    const result = await client.query(query);
    return result.rows[0];
  } finally {
    await client.query("ROLLBACK");
    client.release();
  }
}

describe("database functions under a pg_dump session (search_path = '')", () => {
  it("computes the CID-10 search text, as the generated column does on restore", async () => {
    const row = await underEmptySearchPath(
      "SELECT public.cid10_search_text('Pneumonia não especificada', ARRAY['Pneumonía']) AS folded",
    );

    expect(row).toEqual({ folded: "pneumonia nao especificada pneumonia" });
  });

  it("finds no SQL function without its own search_path calling another public function unqualified", async () => {
    const { rows } = await pool.query(`
      SELECT p.proname AS name, p.prosrc AS body,
             coalesce(array_to_string(p.proconfig, ',') LIKE '%search_path=%', false) AS "hasSearchPath"
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
      JOIN pg_language l ON l.oid = p.prolang
      WHERE n.nspname = 'public' AND l.lanname = 'sql'
    `);
    const functions = z.array(functionRow).parse(rows);
    const names = functions.map((fn) => fn.name);

    const unqualifiedCalls = functions
      .filter((fn) => !fn.hasSearchPath)
      .flatMap((fn) =>
        names
          .filter((callee) => new RegExp(`(?<![.\\w"])${callee}\\s*\\(`).test(fn.body))
          .map((callee) => `${fn.name} -> ${callee}`),
      );

    expect(unqualifiedCalls).toEqual([]);
  });
});
