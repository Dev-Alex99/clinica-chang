import { verifyRuntimeRoleAtStartup } from "@/db/runtime-role-gate";
import { assertMfaEncryptionKey } from "@/lib/auth/mfa/secret-crypto";
import { getServerEnv } from "@/lib/env";
import { parseCanonicalHost } from "@/lib/http/canonical-host";
import { assertPsychologyEncryptionKey } from "@/lib/psychology/crypto";

export function assertProductionEnvironment(): void {
  if (process.env.NODE_ENV !== "production") {
    return;
  }

  getServerEnv();
  // The middleware reads it on every request; a malformed value stops the server here instead.
  parseCanonicalHost(process.env.CANONICAL_HOST);
  assertPsychologyEncryptionKey();
  assertMfaEncryptionKey();
}

/**
 * Clinic isolation rests on Row-Level Security, which a superuser or BYPASSRLS role skips. In
 * every environment the server refuses to run clinic queries on such a connection (spec 02,
 * ticket 16). If PostgreSQL is temporarily unreachable at start-up, verification is retried with
 * backoff and enforced fail-closed on the first pool connection so the server recovers without
 * restarting (reliability ticket 08).
 */
export async function assertRestrictedDatabaseRole(): Promise<void> {
  await verifyRuntimeRoleAtStartup(getServerEnv().DATABASE_URL);
}
