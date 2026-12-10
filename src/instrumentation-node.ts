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
