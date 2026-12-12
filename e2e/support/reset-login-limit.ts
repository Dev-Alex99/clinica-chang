import { Client } from "pg";
import { LOGIN_ACCOUNT_RATE_LIMIT_ROUTE } from "../../src/lib/rate-limit/login-rate-limit-routes";
import { PLATFORM_RATE_LIMIT_SCOPE, rateLimitKey } from "../../src/lib/rate-limit/rate-limit-store";
import { resolveE2eEnvironment } from "../../src/test/e2e-environment";
import { loadTestDatabaseContext } from "../../src/test/test-database";

/**
 * Clears the per-account login limit (10 logins in 15 minutes) of dev-only staff accounts in the
 * disposable E2E database. The specs of one run share these accounts, so a spec that signs one in
 * several times gives the later specs their budget back.
 */
export async function resetLoginLimit(emails: readonly string[]): Promise<void> {
  const { databaseUrl } = resolveE2eEnvironment(
    loadTestDatabaseContext(process.cwd(), process.env),
  );
  const keys = emails.map((email) =>
    rateLimitKey(PLATFORM_RATE_LIMIT_SCOPE, LOGIN_ACCOUNT_RATE_LIMIT_ROUTE, email.toLowerCase()),
  );
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    await client.query("DELETE FROM rate_limit_counters WHERE key_hash = ANY($1::text[])", [keys]);
  } finally {
    await client.end();
  }
}
