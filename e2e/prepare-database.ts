import { resolveE2eEnvironment } from "../src/test/e2e-environment";
import { loadTestDatabaseContext, recreateTestDatabase } from "../src/test/test-database";

/**
 * Gives the E2E run a clean, migrated database before the app starts. The seed runs as a
 * separate step afterwards because it executes on import.
 *
 * The database is derived the same way `playwright.config.ts` derives it, and the run stops
 * if `DATABASE_URL` points anywhere else, so a `DATABASE_URL` exported in the shell can never
 * make this script drop a different database.
 */
async function main(): Promise<void> {
  const { databaseUrl } = resolveE2eEnvironment(
    loadTestDatabaseContext(process.cwd(), process.env),
  );
  if (process.env.DATABASE_URL !== databaseUrl) {
    throw new Error(
      "DATABASE_URL is not this worktree's E2E database; run this through `pnpm test:e2e`.",
    );
  }
  await recreateTestDatabase(databaseUrl);
}

main().catch((error: unknown) => {
  process.stderr.write(
    `E2E database preparation failed: ${error instanceof Error ? error.message : "unknown error"}\n`,
  );
  process.exitCode = 1;
});
