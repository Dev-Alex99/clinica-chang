import { Client } from "pg";
import { MFA_ATTEMPT_SCOPE } from "../../src/lib/auth/mfa/attempt-limiter";
import { PLATFORM_RATE_LIMIT_SCOPE, rateLimitKey } from "../../src/lib/rate-limit/rate-limit-store";
import { resolveE2eEnvironment } from "../../src/test/e2e-environment";
import { loadTestDatabaseContext } from "../../src/test/test-database";

/**
 * Returns dev-only staff accounts of the disposable E2E database to "second factor not set up"
 * and clears their per-user MFA attempt counter (5 per 15 minutes), so specs sharing one seeded
 * database can enroll them again without tripping the limiter. `mfa_required` stays, so the next
 * login goes through the enrollment.
 */
export async function resetStaffMfa(emails: readonly string[]): Promise<void> {
  const { databaseUrl } = resolveE2eEnvironment(
    loadTestDatabaseContext(process.cwd(), process.env),
  );
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query<{ readonly id: string }>(
      "SELECT id FROM users WHERE email = ANY($1::text[])",
      [emails],
    );
    const userIds = rows.map((row) => row.id);
    if (userIds.length > 0) {
      const mfaLimitKeys = userIds.map((userId) =>
        rateLimitKey(PLATFORM_RATE_LIMIT_SCOPE, MFA_ATTEMPT_SCOPE, userId),
      );
      await client.query("DELETE FROM user_mfa_recovery_codes WHERE user_id = ANY($1::uuid[])", [
        userIds,
      ]);
      await client.query("DELETE FROM user_remembered_devices WHERE user_id = ANY($1::uuid[])", [
        userIds,
      ]);
      await client.query("DELETE FROM rate_limit_counters WHERE key_hash = ANY($1::text[])", [
        mfaLimitKeys,
      ]);
      await client.query(
        "UPDATE users SET mfa_enabled = false, mfa_secret_enc = NULL, mfa_last_used_step = NULL WHERE id = ANY($1::uuid[])",
        [userIds],
      );
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    await client.end();
  }
}
