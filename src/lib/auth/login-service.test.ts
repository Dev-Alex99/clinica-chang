import { and, eq, isNull } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { asPlatformDb } from "@/db";
import type { PlatformDb } from "@/db";
import * as schema from "@/db/schema";
import { auditLogs, sessions } from "@/db/schema";
import { updateAdminUser } from "@/lib/admin/users-service";
import { MFA_MAX_ATTEMPTS } from "@/lib/auth/mfa/attempt-limiter";
import { confirmMfaEnrollment, startMfaEnrollment } from "@/lib/auth/mfa/mfa-service";
import type { MfaDependencies } from "@/lib/auth/mfa/mfa-service";
import {
  createMfaTestDependencies,
  createTestClock,
  insertStaffUser,
} from "@/lib/auth/mfa/test-fixtures";
import type { StaffFixture } from "@/lib/auth/mfa/test-fixtures";
import { decodeBase32, totpCodeAt } from "@/lib/auth/mfa/totp";
import { getSessionActor, lockSession } from "@/lib/auth/session";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { loginWithPassword } from "./login-service";
import type { PasswordLoginInput } from "./login-service";
import { legacyClinicScope } from "@/test/test-clinic";

const clientMeta: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-login-service",
};

describe("password login with a second factor", () => {
  let pool: Pool;
  let db: PlatformDb;
  const clock = createTestClock();
  let deps: MfaDependencies;

  beforeAll(() => {
    pool = new Pool({ connectionString: inject("testDatabaseUrl") });
    db = asPlatformDb(drizzle(pool, { schema }));
    deps = createMfaTestDependencies(db, clock);
  });

  afterAll(async () => {
    await pool.end();
  });

  function login(user: StaffFixture, extra: Partial<PasswordLoginInput> = {}) {
    return loginWithPassword(
      { identifier: user.email, password: user.password, unlockCurrentSession: false, ...extra },
      { currentSessionToken: "", clientMeta },
      deps,
    );
  }

  async function activeSessionCount(userId: string): Promise<number> {
    const rows = await db
      .select({ id: sessions.id })
      .from(sessions)
      .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)));
    return rows.length;
  }

  async function auditActionsFor(userId: string): Promise<string[]> {
    const rows = await db
      .select({ action: auditLogs.action })
      .from(auditLogs)
      .where(eq(auditLogs.actorId, userId))
      .orderBy(auditLogs.createdAt);
    return rows.map((row) => row.action);
  }

  async function enrolledUser(roles: StaffFixture["actor"]["roles"]) {
    const user = await insertStaffUser(db, roles);
    const { secret } = await startMfaEnrollment(user.actor, deps);
    const key = decodeBase32(secret);
    const { recoveryCodes } = await confirmMfaEnrollment(
      user.actor,
      { code: totpCodeAt(key, clock.unixSeconds()) },
      { currentSessionToken: "", clientMeta },
      deps,
    );
    clock.advanceSeconds(30);
    return { user, key, recoveryCodes };
  }

  it("refuses the password alone or with a wrong code, and opens no session", async () => {
    const { user, key } = await enrolledUser(["PSYCHOLOGIST"]);

    expect(await login(user)).toEqual({ kind: "MFA_REQUIRED" });
    expect(await login(user, { totpCode: totpCodeAt(key, clock.unixSeconds() - 600) })).toEqual({
      kind: "MFA_INVALID",
    });
    // A wrong password never reveals that the account has a second factor.
    expect(await login(user, { password: "senha-errada-123" })).toEqual({
      kind: "INVALID_CREDENTIALS",
    });

    expect(await activeSessionCount(user.id)).toBe(0);
    expect(await auditActionsFor(user.id)).toContain("MFA_VERIFICATION_FAILED");
  });

  it("opens a session with the current code and rejects the same code a second time", async () => {
    const { user, key } = await enrolledUser(["ADMIN"]);
    const code = totpCodeAt(key, clock.unixSeconds());

    const first = await login(user, { totpCode: code });
    expect(first.kind).toBe("SUCCESS");
    expect(first.kind === "SUCCESS" && first.mfaSetupRequired).toBe(false);

    expect(await login(user, { totpCode: code })).toEqual({ kind: "MFA_INVALID" });
    expect(await activeSessionCount(user.id)).toBe(1);
  });

  it("accepts each recovery code exactly once and audits its use", async () => {
    const { user, recoveryCodes } = await enrolledUser(["PSYCHOLOGIST"]);
    const recoveryCode = recoveryCodes[3] ?? "";

    expect((await login(user, { recoveryCode: recoveryCode.toLowerCase() })).kind).toBe("SUCCESS");
    expect(await login(user, { recoveryCode })).toEqual({ kind: "MFA_INVALID" });
    expect(await auditActionsFor(user.id)).toContain("MFA_RECOVERY_CODE_USED");
  });

  it("rate-limits second-factor attempts, even when the right code finally arrives", async () => {
    const { user, key } = await enrolledUser(["ADMIN"]);
    const wrongCode = totpCodeAt(key, clock.unixSeconds() - 600);

    let outcome = await login(user, { totpCode: wrongCode });
    for (
      let attempt = 1;
      attempt < MFA_MAX_ATTEMPTS && outcome.kind === "MFA_INVALID";
      attempt += 1
    ) {
      outcome = await login(user, { totpCode: wrongCode });
    }
    const blocked = await login(user, { totpCode: totpCodeAt(key, clock.unixSeconds()) });

    expect(blocked.kind).toBe("MFA_RATE_LIMITED");
    expect(blocked.kind === "MFA_RATE_LIMITED" && blocked.retryAfterSeconds).toBeGreaterThan(0);
    expect(await activeSessionCount(user.id)).toBe(0);
    expect(await auditActionsFor(user.id)).toContain("MFA_RATE_LIMITED");
  });

  it("unlocks one's own locked session with the password alone, but never another account", async () => {
    const { user, key } = await enrolledUser(["PSYCHOLOGIST"]);
    const signedIn = await login(user, { totpCode: totpCodeAt(key, clock.unixSeconds()) });
    if (signedIn.kind !== "SUCCESS") {
      throw new Error(`expected SUCCESS, got ${signedIn.kind}`);
    }
    await lockSession(signedIn.session.token, clientMeta, db);

    const unlocked = await loginWithPassword(
      { identifier: "", password: user.password, unlockCurrentSession: true },
      { currentSessionToken: signedIn.session.token, clientMeta },
      deps,
    );
    expect(unlocked.kind).toBe("SUCCESS");

    // Naming an account turns the request into a full login, second factor included.
    const named = await loginWithPassword(
      { identifier: user.email, password: user.password, unlockCurrentSession: true },
      { currentSessionToken: "", clientMeta },
      deps,
    );
    expect(named).toEqual({ kind: "MFA_REQUIRED" });
  });

  it("does not let an ADMIN who sets a temporary password in without the owner's second factor", async () => {
    const admin = await insertStaffUser(db, ["ADMIN"]);
    // Any user may enroll voluntarily; a secretary needs no professional profile to update.
    const { user: owner } = await enrolledUser(["SECRETARY"]);
    const temporaryPassword = "Temporaria-2026!";

    await updateAdminUser(
      legacyClinicScope(db),
      admin.actor,
      owner.id,
      { newPassword: temporaryPassword },
      clientMeta,
    );

    expect(await login(owner, { password: temporaryPassword })).toEqual({ kind: "MFA_REQUIRED" });
    expect(await activeSessionCount(owner.id)).toBe(0);
  });

  it.each([
    ["ADMIN + DOCTOR", ["ADMIN", "DOCTOR"] as const],
    ["DOCTOR", ["DOCTOR"] as const],
    ["PSYCHOLOGIST", ["PSYCHOLOGIST"] as const],
  ])(
    "gives a %s without MFA a session that only the enrollment flow accepts",
    async (_label, roles) => {
      const user = await insertStaffUser(db, [...roles]);

      const outcome = await login(user);
      if (outcome.kind !== "SUCCESS") {
        throw new Error(`expected SUCCESS, got ${outcome.kind}`);
      }
      expect(outcome.mfaSetupRequired).toBe(true);
      const token = outcome.session.token;

      expect(await getSessionActor(token, { db })).toBeNull();
      expect(await getSessionActor(token, { db, includePendingMfaEnrollment: true })).toMatchObject(
        {
          userId: user.id,
        },
      );

      const { secret } = await startMfaEnrollment(user.actor, deps);
      await confirmMfaEnrollment(
        user.actor,
        { code: totpCodeAt(decodeBase32(secret), clock.unixSeconds()) },
        { currentSessionToken: token, clientMeta },
        deps,
      );
      expect(await getSessionActor(token, { db })).toMatchObject({ userId: user.id });
    },
  );

  it("lets roles without the MFA mandate (SECRETARY) work without enrolling", async () => {
    const secretary = await insertStaffUser(db, ["SECRETARY"]);

    const outcome = await login(secretary);
    if (outcome.kind !== "SUCCESS") {
      throw new Error(`expected SUCCESS, got ${outcome.kind}`);
    }
    expect(outcome.mfaSetupRequired).toBe(false);
    expect(await getSessionActor(outcome.session.token, { db })).toMatchObject({
      userId: secretary.id,
    });
  });
});
