import type { TestProject } from "vitest/node";
import { loadTestDatabaseContext, prepareTestDatabase, resolveTestDatabaseUrl } from "./test-database";

declare module "vitest" {
  export interface ProvidedContext {
    /** Disposable, migrated database for this worktree; read it with `inject("testDatabaseUrl")`. */
    testDatabaseUrl: string;
  }
}

/** Resolves this worktree's disposable test database, creates and migrates it, and shares its URL. */
export default async function setup(project: TestProject): Promise<void> {
  const databaseUrl = resolveTestDatabaseUrl(loadTestDatabaseContext(process.cwd(), process.env));
  await prepareTestDatabase(databaseUrl);
  project.provide("testDatabaseUrl", databaseUrl);
}
