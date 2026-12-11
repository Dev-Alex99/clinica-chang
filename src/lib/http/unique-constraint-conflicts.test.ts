import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { UNIQUE_CONFLICTS } from "./unique-constraint-conflicts";

describe("UNIQUE_CONFLICTS", () => {
  const client = new Client({ connectionString: inject("testDatabaseUrl") });

  beforeAll(async () => {
    await client.connect();
  });

  afterAll(async () => {
    await client.end();
  });

  it("names only unique indexes that exist in the migrated schema", async () => {
    const names = [...UNIQUE_CONFLICTS.keys()];
    const { rows } = await client.query<{ relname: string }>(
      `SELECT c.relname
         FROM pg_index i
         JOIN pg_class c ON c.oid = i.indexrelid
         JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE i.indisunique AND n.nspname = 'public' AND c.relname = ANY($1::text[])`,
      [names],
    );

    expect(rows.map((row) => row.relname).sort()).toEqual([...names].sort());
  });
});
