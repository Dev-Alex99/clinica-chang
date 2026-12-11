import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import type { TestProject } from "vitest/node";
import * as schema from "@/db/schema";
import { syncObservationCodes } from "@/db/seed-observation-codes";
import { OWNER_ROLE } from "./database-owner";
import { installDdlGuard } from "./ddl-lane";
import { loadTestDatabaseContext, prepareTestDatabase, resolveTestDatabaseUrl } from "./test-database";

declare module "vitest" {
  export interface ProvidedContext {
    /** Disposable, migrated database for this worktree; read it with `inject("testDatabaseUrl")`. */
    testDatabaseUrl: string;
  }
}

/** This worktree's shared test database, as {@link resolveTestDatabaseUrl} picks it. */
export function worktreeTestDatabaseUrl(): string {
  return resolveTestDatabaseUrl(loadTestDatabaseContext(process.cwd(), process.env));
}

/**
 * Creates and migrates `databaseUrl`, and shares it with the project's tests. A stale database
 * (built by a superuser, or whose applied migrations diverged from the journal) is rebuilt, and
 * the run says why.
 */
export async function provideTestDatabase(project: TestProject, databaseUrl: string): Promise<void> {
  const { reason } = await prepareTestDatabase(databaseUrl);
  if (reason !== null) {
    const databaseName = new URL(databaseUrl).pathname.slice(1);
    process.stderr.write(
      `Test database ${databaseName} was recreated: ${reason}.\n`,
    );
  }
  await syncShippedObservationCodes(databaseUrl);
  project.provide("testDatabaseUrl", databaseUrl);
}

/**
 * What the deploy bootstrap does after the migrations: upsert the observation codes the
 * repository ships (the vital signs and those the ultrasound exam definitions declare).
 */
async function syncShippedObservationCodes(databaseUrl: string): Promise<void> {
  const pool = new Pool({ connectionString: databaseUrl, max: 1, options: `-c role=${OWNER_ROLE}` });
  try {
    await syncObservationCodes(drizzle(pool, { schema }));
  } finally {
    await pool.end();
  }
}

/**
 * The "node" project's files run in parallel on this worktree's test database, so it refuses
 * DDL (ticket 03/19): schema-changing tests belong to the "ddl" project (`ddl-global-setup.ts`).
 */
export default async function setup(project: TestProject): Promise<void> {
  const databaseUrl = worktreeTestDatabaseUrl();
  await provideTestDatabase(project, databaseUrl);
  await installDdlGuard(databaseUrl);
}
