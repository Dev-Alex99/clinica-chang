import type { AppDatabase, PlatformDb } from "@/db";
import { LEGACY_CLINIC_ID } from "@/db/clinic-id";
import type { ClinicId } from "@/db/clinic-id";
import { userRoles, userTermsAcceptances, users } from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import { hashPassword } from "@/lib/auth/password";
import type { AuthActor, Role } from "@/lib/auth/roles";
import { CURRENT_PLATFORM_TERMS_VERSION } from "@/lib/privacy/platform-terms-content";
import { createPostgresRateLimitStore } from "@/lib/rate-limit/rate-limit-store";
import { createMfaAttemptLimiter } from "./attempt-limiter";
import type { MfaDependencies } from "./mfa-service";

export interface StaffFixture {
  readonly id: string;
  readonly email: string;
  readonly password: string;
  readonly actor: AuthActor;
}

/**
 * Inserts an active staff user with a real password hash, for MFA and login tests. Its roles belong
 * to `clinicId` (clinic nº 1 unless given), written with an explicit `clinic_id` as the owner.
 */
export async function insertStaffUser(
  db: AppDatabase,
  roles: readonly Role[],
  clinicId: ClinicId = LEGACY_CLINIC_ID,
  options: { readonly acceptTerms?: boolean } = {},
): Promise<StaffFixture> {
  const id = generateUuidV7();
  const email = `mfa.${id.replace(/-/g, "").slice(-12)}@clinicachang.local`;
  const password = `Senha-Teste-${id.slice(-6)}`;
  await db.insert(users).values({
    id,
    email,
    passwordHash: await hashPassword(password),
    fullName: "Usuário de Teste MFA",
  });
  await db.insert(userRoles).values(roles.map((role) => ({ clinicId, userId: id, role })));
  if (options.acceptTerms !== false) {
    await db.insert(userTermsAcceptances).values({
      userId: id,
      termsVersion: CURRENT_PLATFORM_TERMS_VERSION,
    });
  }
  return {
    id,
    email,
    password,
    actor: { userId: id, roles, professionalId: null, councilType: null, councilNumber: null },
  };
}

/** A controllable clock: tests move time forward so each TOTP code lands in a fresh step. */
export interface TestClock {
  readonly now: () => Date;
  readonly unixSeconds: () => number;
  readonly advanceSeconds: (seconds: number) => void;
}

export function createTestClock(start: Date = new Date()): TestClock {
  let current = start.getTime();
  return {
    now: () => new Date(current),
    unixSeconds: () => Math.floor(current / 1000),
    advanceSeconds: (seconds) => {
      current += seconds * 1000;
    },
  };
}

export function createMfaTestDependencies(db: PlatformDb, clock: TestClock): MfaDependencies {
  // The real persistent limiter, on the test database and the test clock.
  return {
    db,
    limiter: createMfaAttemptLimiter(createPostgresRateLimitStore(db, { now: clock.now })),
    clock: clock.now,
  };
}
