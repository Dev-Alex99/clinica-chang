import type { TestProject } from "vitest/node";
import { toDdlDatabaseUrl } from "./ddl-lane";
import { provideTestDatabase, worktreeTestDatabaseUrl } from "./global-setup";

/**
 * The "ddl" project (`*.ddl.test.ts`) runs its files one at a time on `*_ddl_test`, a database
 * of its own without the DDL guard, so its schema changes never lock out the parallel files.
 */
export default async function setup(project: TestProject): Promise<void> {
  await provideTestDatabase(project, toDdlDatabaseUrl(worktreeTestDatabaseUrl()));
}
