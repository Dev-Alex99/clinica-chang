import { recreateTestDatabase } from "../src/test/test-database";

/**
 * Gives the E2E run a clean, migrated database before the app starts. The seed runs as a
 * separate step afterwards because it executes on import.
 */
async function main(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL;
  if (databaseUrl === undefined || databaseUrl.length === 0) {
    throw new Error("DATABASE_URL must point at the E2E database; run this through `pnpm test:e2e`.");
  }
  await recreateTestDatabase(databaseUrl);
}

main().catch((error: unknown) => {
  process.stderr.write(`E2E database preparation failed: ${error instanceof Error ? error.message : "unknown error"}\n`);
  process.exitCode = 1;
});
