import { Client } from "pg";
import { resolveE2eEnvironment } from "../../src/test/e2e-environment";
import { loadTestDatabaseContext } from "../../src/test/test-database";

/**
 * Returns dev-only staff accounts of the disposable E2E database to "second factor not set up",
 * so a spec can enroll them again whatever an earlier spec of the same run did (the run shares
 * one seeded database). `mfa_required` stays, so the next login goes through the enrollment.
 */
export async function resetStaffMfa(emails: readonly string[]): Promise<void> {
  const { databaseUrl } = resolveE2eEnvironment(
    loadTestDatabaseContext(process.cwd(), process.env),
  );
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    const target = "SELECT id FROM users WHERE email = ANY($1::text[])";
    await client.query("BEGIN");
    await client.query(`DELETE FROM user_mfa_recovery_codes WHERE user_id IN (${target})`, [
      emails,
    ]);
    await client.query(`DELETE FROM user_remembered_devices WHERE user_id IN (${target})`, [
      emails,
    ]);
    await client.query(
      "UPDATE users SET mfa_enabled = false, mfa_secret_enc = NULL, mfa_last_used_step = NULL WHERE email = ANY($1::text[])",
      [emails],
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    await client.end();
  }
}
