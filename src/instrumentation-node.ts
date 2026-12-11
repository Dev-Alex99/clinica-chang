import { assertRuntimeRoleIsRestricted } from "@/db/runtime-role";
import { assertMfaEncryptionKey } from "@/lib/auth/mfa/secret-crypto";
import { getServerEnv } from "@/lib/env";
import { assertPsychologyEncryptionKey } from "@/lib/psychology/crypto";

export function assertProductionEnvironment(): void {
  if (process.env.NODE_ENV !== "production") {
    return;
  }

  getServerEnv();
  assertPsychologyEncryptionKey();
  assertMfaEncryptionKey();
}

/**
 * Clinic isolation rests on Row-Level Security, which a superuser or BYPASSRLS role skips. In
 * every environment the server refuses to start on such a connection (spec 02, ticket 16).
 */
export async function assertRestrictedDatabaseRole(): Promise<void> {
  await assertRuntimeRoleIsRestricted(getServerEnv().DATABASE_URL);
}
