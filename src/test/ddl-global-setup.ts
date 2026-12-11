import type { TestProject } from "vitest/node";
import { toDdlDatabaseUrl } from "./ddl-lane";
import {
  loadReferenceCatalogs,
  provideTestDatabase,
  worktreeTestDatabaseUrl,
} from "./global-setup";

/**
 * The "ddl" project (`*.ddl.test.ts`) runs its files one at a time on `*_ddl_test`, a database
 * of its own without the DDL guard, so its schema changes never lock out the parallel files. It
 * gets the catalogs the deploy bootstrap loads too: the isolation graph records a lab value.
 */
export default async function setup(project: TestProject): Promise<void> {
  const databaseUrl = toDdlDatabaseUrl(worktreeTestDatabaseUrl());
  await provideTestDatabase(project, databaseUrl);
  await loadReferenceCatalogs(databaseUrl);
}
