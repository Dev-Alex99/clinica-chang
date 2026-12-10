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
 * A database whose applied migrations diverged from the journal is rebuilt, and the run says so.
 */
export default async function setup(project: TestProject): Promise<void> {
  const databaseUrl = resolveTestDatabaseUrl(loadTestDatabaseContext(process.cwd(), process.env));
  const { recreated } = await prepareTestDatabase(databaseUrl);
  if (recreated) {
    const databaseName = new URL(databaseUrl).pathname.slice(1);
    process.stderr.write(
      `Test database ${databaseName} was recreated: its applied migrations diverged from drizzle/meta/_journal.json.\n`,
    );
  }
  project.provide("testDatabaseUrl", databaseUrl);
}
