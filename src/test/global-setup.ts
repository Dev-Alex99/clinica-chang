import { resolve } from "node:path";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import type { TestProject } from "vitest/node";
import * as schema from "../db/schema";
import { syncReferenceCatalogs } from "../db/seed-catalogs";
import { syncObservationCodes } from "../db/seed-observation-codes";
import { syncPayloadSchemas } from "../db/seed-payload-schemas";
import { CID_CIAP_CATALOG_PATH, loadCidCiapCatalog } from "../lib/catalogs/cid-ciap-catalog-file";
import { connectionBudgetWarning } from "./connection-budget";
import { OWNER_ROLE } from "./database-owner";
import { installDdlGuard } from "./ddl-lane";
import {
  loadTestDatabaseContext,
  prepareTestDatabase,
  resolveTestDatabaseUrl,
} from "./test-database";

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
export async function provideTestDatabase(
  project: TestProject,
  databaseUrl: string,
): Promise<void> {
  const { reason } = await prepareTestDatabase(databaseUrl);
  if (reason !== null) {
    const databaseName = new URL(databaseUrl).pathname.slice(1);
    process.stderr.write(`Test database ${databaseName} was recreated: ${reason}.\n`);
  }
  project.provide("testDatabaseUrl", databaseUrl);
}

/**
 * Loads the bundled CID-10 / CIAP-2 catalog as the deploy bootstrap does, so searches and FKs see the
 * full DATASUS table, and upserts the observation codes the bootstrap ships (spec 04, D2). Idempotent: on an up-to-date database
 * both syncs write no row (review N5), and take only their advisory locks.
 */
export async function loadReferenceCatalogs(databaseUrl: string): Promise<void> {
  const pool = new Pool({
    connectionString: databaseUrl,
    max: 1,
    options: `-c role=${OWNER_ROLE}`,
  });
  try {
    const catalog = loadCidCiapCatalog(resolve(process.cwd(), CID_CIAP_CATALOG_PATH));
    await drizzle(pool, { schema }).transaction(async (tx) => {
      await syncReferenceCatalogs(tx, catalog);
      // The clinical form keys specialties reference (env/03): shipped from the TS map, never by a migration.
      await syncPayloadSchemas(tx);
      // The observation codes beyond the vital signs (lab analytes, Gineco history, USG measurements) and the lab panels (spec 04).
      await syncObservationCodes(tx);
    });
  } finally {
    await pool.end();
  }
}

/** Says once per run when the server cannot hold several worktrees' runs at once (env/03). */
async function warnAboutConnectionBudget(databaseUrl: string): Promise<void> {
  const pool = new Pool({ connectionString: databaseUrl, max: 1 });
  try {
    const { rows } = await pool.query<{ max_connections: string }>("SHOW max_connections");
    const warning = connectionBudgetWarning(Number(rows[0]?.max_connections ?? "0"));
    if (warning !== null) {
      process.stderr.write(`${warning}\n`);
    }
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
  await loadReferenceCatalogs(databaseUrl);
  if (process.env.CI === undefined) {
    await warnAboutConnectionBudget(databaseUrl);
  }
}
