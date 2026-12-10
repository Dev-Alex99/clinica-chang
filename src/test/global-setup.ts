import type { TestProject } from "vitest/node";
import { loadTestDatabaseContext, prepareTestDatabase, resolveTestDatabaseUrl } from "./test-database";

declare module "vitest" {
  export interface ProvidedContext {
    /** Disposable, migrated database for this worktree; read it with `inject("testDatabaseUrl")`. */
    testDatabaseUrl: string;
  }
}

/**
 * Resolves this worktree's disposable test database, creates and migrates it, and shares its URL.
 * A stale database (built by a superuser, or whose applied migrations diverged from the journal)
 * is rebuilt, and the run says why.
 */
export default async function setup(project: TestProject): Promise<void> {
  const databaseUrl = resolveTestDatabaseUrl(loadTestDatabaseContext(process.cwd(), process.env));
  const { reason } = await prepareTestDatabase(databaseUrl);
  if (reason !== null) {
    const databaseName = new URL(databaseUrl).pathname.slice(1);
    process.stderr.write(
      `Test database ${databaseName} was recreated: ${reason}.\n`,
    );
  }
  project.provide("testDatabaseUrl", databaseUrl);
}
