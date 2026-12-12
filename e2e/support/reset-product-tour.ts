import { Client } from "pg";
import { resolveE2eEnvironment } from "../../src/test/e2e-environment";
import { loadTestDatabaseContext } from "../../src/test/test-database";

/**
 * Forgets whether dev-only staff accounts of the disposable E2E database completed or skipped the
 * first-run tour, in every clinic, so a spec sees the first login's offer whatever ran before.
 */
export async function resetProductTour(emails: readonly string[]): Promise<void> {
  const { databaseUrl } = resolveE2eEnvironment(
    loadTestDatabaseContext(process.cwd(), process.env),
  );
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    await client.query(
      "DELETE FROM product_tour_progress WHERE user_id IN (SELECT id FROM users WHERE email = ANY($1::text[]))",
      [emails],
    );
  } finally {
    await client.end();
  }
}
