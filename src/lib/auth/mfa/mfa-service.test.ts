import { and, eq, isNull } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { asPlatformDb } from "@/db";
import type { PlatformDb } from "@/db";
import * as schema from "@/db/schema";
import { auditLogs, sessions, users } from "@/db/schema";
import { AuthorizationError } from "@/lib/auth/rbac";
import { createSession } from "@/lib/auth/session";
import { LEGACY_CLINIC_ID } from "@/db/clinic-id";
import { createTenantScope } from "@/db/tenant-scope";
import type { TenantScope } from "@/db/tenant-scope";
import type { RequestClientMetadata } from "@/lib/auth/session";
import {
  confirmMfaEnrollment,
  getMfaStatus,
  MfaError,
  resetUserMfa,
  startMfaEnrollment,
} from "./mfa-service";
import type { MfaDependencies } from "./mfa-service";
import { createMfaTestDependencies, createTestClock, insertStaffUser } from "./test-fixtures";
import type { StaffFixture } from "./test-fixtures";
import { decodeBase32, totpCodeAt } from "./totp";

const clientMeta: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-mfa-service",
};

describe("MFA enrollment, status and admin reset", () => {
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

  /** The fixtures' clinic (nº 1), whose ADMIN resets the factor of its own members. */
  function legacyScope(): TenantScope {
    return createTenantScope(LEGACY_CLINIC_ID, db);
  }

  async function auditActionsFor(userId: string): Promise<string[]> {
    const rows = await db
      .select({ action: auditLogs.action })
      .from(auditLogs)
      .where(eq(auditLogs.actorId, userId))
      .orderBy(auditLogs.createdAt);
    return rows.map((row) => row.action);
  }

  async function enroll(user: StaffFixture, sessionToken = "") {
    const { secret } = await startMfaEnrollment(user.actor, deps);
    const key = decodeBase32(secret);
    clock.advanceSeconds(30);
    const { recoveryCodes } = await confirmMfaEnrollment(
      user.actor,
      { code: totpCodeAt(key, clock.unixSeconds()) },
      { currentSessionToken: sessionToken, clientMeta },
      deps,
    );
    return { key, secret, recoveryCodes };
  }

  it("enrolls a user with a TOTP app and issues ten single-use recovery codes", async () => {
    const user = await insertStaffUser(db, ["SECRETARY"]);
    expect(await getMfaStatus(user.actor, deps)).toEqual({
      enabled: false,
      required: false,
      recoveryCodesRemaining: 0,
    });

    const enrollment = await startMfaEnrollment(user.actor, deps);
    expect(enrollment.secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(enrollment.otpauthUri).toContain(`secret=${enrollment.secret}`);
    expect(enrollment.otpauthUri).toContain(encodeURIComponent(user.email));
    expect(enrollment.qrCodeDataUrl).toMatch(/^data:image\/png;base64,/);

    const { recoveryCodes } = await confirmMfaEnrollment(
      user.actor,
      { code: totpCodeAt(decodeBase32(enrollment.secret), clock.unixSeconds()) },
      { currentSessionToken: "", clientMeta },
      deps,
    );

    expect(recoveryCodes).toHaveLength(10);
    expect(new Set(recoveryCodes).size).toBe(10);
    expect(recoveryCodes.every((code) => /^[0-9A-Z]{4}(-[0-9A-Z]{4}){3}$/.test(code))).toBe(true);
    expect(await getMfaStatus(user.actor, deps)).toEqual({
      enabled: true,
      required: false,
      recoveryCodesRemaining: 10,
    });
    expect(await auditActionsFor(user.id)).toContain("MFA_ENROLLED");
  });

  it("marks MFA as required for ADMIN, PSYCHOLOGIST and DOCTOR, and optional for SECRETARY", async () => {
    const doctor = await insertStaffUser(db, ["DOCTOR"]);
    const psychologist = await insertStaffUser(db, ["PSYCHOLOGIST"]);
    const admin = await insertStaffUser(db, ["ADMIN"]);
    const secretary = await insertStaffUser(db, ["SECRETARY"]);

    expect((await getMfaStatus(doctor.actor, deps)).required).toBe(true);
    expect((await getMfaStatus(psychologist.actor, deps)).required).toBe(true);
    expect((await getMfaStatus(admin.actor, deps)).required).toBe(true);
    expect((await getMfaStatus(secretary.actor, deps)).required).toBe(false);
  });

  it("keeps the enrollment pending and audits the failure when the first code is wrong", async () => {
    const user = await insertStaffUser(db, ["PSYCHOLOGIST"]);
    const { secret } = await startMfaEnrollment(user.actor, deps);
    const wrongCode = totpCodeAt(decodeBase32(secret), clock.unixSeconds() - 600);

    await expect(
      confirmMfaEnrollment(
        user.actor,
        { code: wrongCode },
        { currentSessionToken: "", clientMeta },
        deps,
      ),
    ).rejects.toMatchObject({ code: "MFA_CODE_INVALID", status: 422 });

    expect(await getMfaStatus(user.actor, deps)).toEqual({
      enabled: false,
      required: true,
      recoveryCodesRemaining: 0,
    });
    expect(await auditActionsFor(user.id)).toEqual(["MFA_VERIFICATION_FAILED"]);
  });

  it("refuses to confirm before an enrollment was started and to restart once enabled", async () => {
    const user = await insertStaffUser(db, ["ADMIN"]);
    await expect(
      confirmMfaEnrollment(
        user.actor,
        { code: "123456" },
        { currentSessionToken: "", clientMeta },
        deps,
      ),
    ).rejects.toMatchObject({ code: "MFA_ENROLLMENT_NOT_STARTED", status: 409 });

    await enroll(user);
    await expect(startMfaEnrollment(user.actor, deps)).rejects.toBeInstanceOf(MfaError);
    await expect(startMfaEnrollment(user.actor, deps)).rejects.toMatchObject({
      code: "MFA_ALREADY_ENABLED",
    });
  });

  it("stores the secret encrypted and never writes it to the audit trail", async () => {
    const user = await insertStaffUser(db, ["ADMIN"]);
    const { key, secret, recoveryCodes } = await enroll(user);

    const [row] = await db
      .select({ mfaEnabled: users.mfaEnabled, mfaSecretEnc: users.mfaSecretEnc })
      .from(users)
      .where(eq(users.id, user.id));
    expect(row?.mfaEnabled).toBe(true);
    const stored = row?.mfaSecretEnc ?? Buffer.alloc(0);
    expect(stored.length).toBeGreaterThan(key.length);
    expect(stored.includes(key)).toBe(false);
    expect(stored.toString("latin1")).not.toContain(secret);

    const auditRows = await db
      .select({ metadata: auditLogs.metadata })
      .from(auditLogs)
      .where(eq(auditLogs.actorId, user.id));
    const serializedAudit = JSON.stringify(auditRows);
    expect(serializedAudit).not.toContain(secret);
    expect(recoveryCodes.some((code) => serializedAudit.includes(code))).toBe(false);
  });

  it("signs out the user's other sessions once MFA is enabled, keeping the current one", async () => {
    const user = await insertStaffUser(db, ["DOCTOR"]);
    const current = await createSession(user.id, null, null, db);
    const other = await createSession(user.id, null, null, db);

    await enroll(user, current.token);

    const active = await db
      .select({ id: sessions.id })
      .from(sessions)
      .where(and(eq(sessions.userId, user.id), isNull(sessions.revokedAt)));
    expect(active.map((session) => session.id)).toEqual([current.sessionId]);
    expect(active.map((session) => session.id)).not.toContain(other.sessionId);
  });

  describe("admin reset", () => {
    it("requires the ADMIN role", async () => {
      const doctor = await insertStaffUser(db, ["DOCTOR"]);
      const target = await insertStaffUser(db, ["PSYCHOLOGIST"]);
      await expect(
        resetUserMfa(legacyScope(), doctor.actor, target.id, { code: "123456" }, clientMeta, deps),
      ).rejects.toBeInstanceOf(AuthorizationError);
    });

    it("demands the admin's own valid TOTP and audits a wrong one", async () => {
      const admin = await insertStaffUser(db, ["ADMIN"]);
      const target = await insertStaffUser(db, ["PSYCHOLOGIST"]);
      await enroll(admin);
      const { key: targetKey } = await enroll(target);
      clock.advanceSeconds(30);

      // The target's code is not the admin's second factor.
      await expect(
        resetUserMfa(
          legacyScope(),
          admin.actor,
          target.id,
          { code: totpCodeAt(targetKey, clock.unixSeconds()) },
          clientMeta,
          deps,
        ),
      ).rejects.toMatchObject({ code: "MFA_CODE_INVALID" });
      expect(await getMfaStatus(target.actor, deps)).toMatchObject({ enabled: true });
      expect(await auditActionsFor(admin.id)).toContain("MFA_VERIFICATION_FAILED");
    });

    it("clears the target's factor, recovery codes and sessions, and audits the reset", async () => {
      const admin = await insertStaffUser(db, ["ADMIN"]);
      const target = await insertStaffUser(db, ["PSYCHOLOGIST"]);
      const { key: adminKey } = await enroll(admin);
      await enroll(target);
      const targetSession = await createSession(target.id, null, null, db);
      clock.advanceSeconds(30);

      await resetUserMfa(
        legacyScope(),
        admin.actor,
        target.id,
        { code: totpCodeAt(adminKey, clock.unixSeconds()) },
        clientMeta,
        deps,
      );

      expect(await getMfaStatus(target.actor, deps)).toEqual({
        enabled: false,
        required: true,
        recoveryCodesRemaining: 0,
      });
      const [revoked] = await db
        .select({ revokedAt: sessions.revokedAt })
        .from(sessions)
        .where(eq(sessions.id, targetSession.sessionId));
      expect(revoked?.revokedAt).not.toBeNull();

      const [resetEvent] = await db
        .select({ resourceId: auditLogs.resourceId, actorRole: auditLogs.actorRole })
        .from(auditLogs)
        .where(and(eq(auditLogs.actorId, admin.id), eq(auditLogs.action, "MFA_RESET")));
      expect(resetEvent).toEqual({ resourceId: target.id, actorRole: "ADMIN" });
    });

    it("does not let an admin reset their own factor", async () => {
      const admin = await insertStaffUser(db, ["ADMIN"]);
      const { key } = await enroll(admin);
      clock.advanceSeconds(30);
      await expect(
        resetUserMfa(
          legacyScope(),
          admin.actor,
          admin.id,
          { code: totpCodeAt(key, clock.unixSeconds()) },
          clientMeta,
          deps,
        ),
      ).rejects.toMatchObject({ code: "MFA_RESET_SELF", status: 422 });
    });
  });
});
