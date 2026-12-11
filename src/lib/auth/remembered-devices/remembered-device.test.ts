import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PlatformDb } from "@/db";
import { auditLogs, userRememberedDevices } from "@/db/schema";
import { updateAdminUser } from "@/lib/admin/users-service";
import { changeOwnPassword } from "@/lib/auth/password-change-service";
import { loginWithPassword } from "@/lib/auth/login-service";
import type { PasswordLoginInput, PasswordLoginOutcome } from "@/lib/auth/login-service";
import { confirmMfaEnrollment, resetUserMfa, startMfaEnrollment } from "@/lib/auth/mfa/mfa-service";
import type { MfaDependencies } from "@/lib/auth/mfa/mfa-service";
import {
  createMfaTestDependencies,
  createTestClock,
  insertStaffUser,
} from "@/lib/auth/mfa/test-fixtures";
import type { StaffFixture } from "@/lib/auth/mfa/test-fixtures";
import { decodeBase32, totpCodeAt } from "@/lib/auth/mfa/totp";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { resetPlatformAccountMfa } from "@/lib/platform/account-mfa-reset";
import { updatePlatformAccount } from "@/lib/platform/clinic-operations";
import { legacyClinicScope, openTestDatabases } from "@/test/test-clinic";
import type { TestDatabases } from "@/test/test-clinic";
import {
  forgetRememberedDevices,
  listRememberedDevices,
  REMEMBERED_DEVICE_TTL_DAYS,
} from "./remembered-device-service";

const clientMeta: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
};

interface Enrolled {
  readonly user: StaffFixture;
  readonly key: Buffer;
  readonly recoveryCodes: readonly string[];
}

describe("remembered devices (Lembrar este dispositivo por 30 dias)", () => {
  let databases: TestDatabases;
  /** The application role, as in production: RLS and least-privilege grants apply. */
  let db: PlatformDb;
  const clock = createTestClock();
  let deps: MfaDependencies;

  beforeAll(() => {
    databases = openTestDatabases();
    db = databases.app;
    deps = createMfaTestDependencies(db, clock);
  });

  afterAll(async () => {
    await databases.end();
  });

  async function enroll(user: StaffFixture): Promise<Enrolled> {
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

  async function enrolledUser(roles: StaffFixture["actor"]["roles"] = ["DOCTOR"]) {
    return enroll(await insertStaffUser(databases.owner, roles));
  }

  function login(
    user: Pick<StaffFixture, "email" | "password">,
    extra: Partial<PasswordLoginInput> = {},
    rememberedDeviceToken = "",
  ): Promise<PasswordLoginOutcome> {
    return loginWithPassword(
      { identifier: user.email, password: user.password, unlockCurrentSession: false, ...extra },
      { currentSessionToken: "", clientMeta, rememberedDeviceToken },
      deps,
    );
  }

  function currentCode({ key }: Enrolled): string {
    const code = totpCodeAt(key, clock.unixSeconds());
    clock.advanceSeconds(30);
    return code;
  }

  /** Logs in with a TOTP code and "Lembrar este dispositivo"; returns the cookie token. */
  async function rememberThisBrowser(enrolled: Enrolled): Promise<string> {
    const outcome = await login(enrolled.user, {
      totpCode: currentCode(enrolled),
      rememberDevice: true,
    });
    if (outcome.kind !== "SUCCESS" || outcome.rememberedDevice === null) {
      throw new Error(`expected a remembered device, got ${outcome.kind}`);
    }
    return outcome.rememberedDevice.token;
  }

  async function auditActionsFor(userId: string): Promise<string[]> {
    const rows = await databases.owner
      .select({ action: auditLogs.action })
      .from(auditLogs)
      .where(eq(auditLogs.actorId, userId))
      .orderBy(auditLogs.createdAt);
    return rows.map((row) => row.action);
  }

  it("skips the second factor for a remembered browser, still checking the password", async () => {
    const enrolled = await enrolledUser();
    const token = await rememberThisBrowser(enrolled);

    const outcome = await login(enrolled.user, {}, token);
    expect(outcome.kind).toBe("SUCCESS");
    expect(outcome.kind === "SUCCESS" && outcome.rememberedDevice).toBeNull();
    expect(await login(enrolled.user, { password: "senha-errada-123" }, token)).toEqual({
      kind: "INVALID_CREDENTIALS",
    });
    expect(await auditActionsFor(enrolled.user.id)).toEqual(
      expect.arrayContaining(["MFA_DEVICE_REMEMBERED", "MFA_REMEMBERED_DEVICE_USED"]),
    );
  });

  it("lists the device with a label from the user agent and its last use", async () => {
    const enrolled = await enrolledUser();
    const token = await rememberThisBrowser(enrolled);
    await login(enrolled.user, {}, token);

    const devices = await listRememberedDevices(db, enrolled.user.id, clock.now());
    expect(devices).toHaveLength(1);
    const [device] = devices;
    expect(device).toMatchObject({ label: "Chrome no Windows" });
    expect(device?.lastUsedAt).not.toBeNull();
    const ttlMs = REMEMBERED_DEVICE_TTL_DAYS * 24 * 60 * 60 * 1000;
    expect(device?.expiresAt.getTime()).toBe((device?.createdAt.getTime() ?? 0) + ttlMs);
  });

  it("asks for the code once the 30 days are over, even when the device was used meanwhile", async () => {
    const enrolled = await enrolledUser();
    const token = await rememberThisBrowser(enrolled);

    clock.advanceSeconds((REMEMBERED_DEVICE_TTL_DAYS - 1) * 24 * 60 * 60);
    expect((await login(enrolled.user, {}, token)).kind).toBe("SUCCESS");
    clock.advanceSeconds(2 * 24 * 60 * 60);
    expect(await login(enrolled.user, {}, token)).toEqual({ kind: "MFA_REQUIRED" });
    expect(await listRememberedDevices(db, enrolled.user.id, clock.now())).toEqual([]);
  });

  it("asks for the code with another account's token, an altered token or none", async () => {
    const owner = await enrolledUser();
    const other = await enrolledUser();
    const token = await rememberThisBrowser(owner);
    const altered = `${token.slice(0, -1)}${token.endsWith("A") ? "B" : "A"}`;

    expect(await login(other.user, {}, token)).toEqual({ kind: "MFA_REQUIRED" });
    expect(await login(owner.user, {}, altered)).toEqual({ kind: "MFA_REQUIRED" });
    expect(await login(owner.user)).toEqual({ kind: "MFA_REQUIRED" });
  });

  it("remembers nothing when the box is left unchecked", async () => {
    const enrolled = await enrolledUser();

    const outcome = await login(enrolled.user, { totpCode: currentCode(enrolled) });
    expect(outcome.kind === "SUCCESS" && outcome.rememberedDevice).toBeNull();
    expect(await listRememberedDevices(db, enrolled.user.id, clock.now())).toEqual([]);
  });

  it("remembers a browser whose login used a recovery code", async () => {
    const enrolled = await enrolledUser();

    const outcome = await login(enrolled.user, {
      recoveryCode: enrolled.recoveryCodes[0] ?? "",
      rememberDevice: true,
    });
    expect(outcome.kind === "SUCCESS" && outcome.rememberedDevice).not.toBeNull();
  });

  it("stores only a hash of the token", async () => {
    const enrolled = await enrolledUser();
    const token = await rememberThisBrowser(enrolled);

    const rows = await databases.owner
      .select({ row: sql<string>`row_to_json(${userRememberedDevices})::text` })
      .from(userRememberedDevices)
      .where(eq(userRememberedDevices.userId, enrolled.user.id));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.row).not.toContain(token);
    expect(rows[0]?.row).not.toContain("127.0.0.1");
  });

  describe("forgets the account's devices when the account changes", () => {
    it("on a change of the user's own password", async () => {
      const enrolled = await enrolledUser();
      const token = await rememberThisBrowser(enrolled);
      const newPassword = "Nova-Senha-Segura-2026";

      await changeOwnPassword(
        enrolled.user.actor,
        "",
        { currentPassword: enrolled.user.password, newPassword },
        clientMeta,
        db,
      );

      expect(await login({ ...enrolled.user, password: newPassword }, {}, token)).toEqual({
        kind: "MFA_REQUIRED",
      });
    });

    it("on a temporary password set by an ADMIN", async () => {
      const admin = await insertStaffUser(databases.owner, ["ADMIN"]);
      const enrolled = await enrolledUser(["SECRETARY"]);
      const token = await rememberThisBrowser(enrolled);
      const temporaryPassword = "Temporaria-2026!";

      await updateAdminUser(
        legacyClinicScope(db),
        admin.actor,
        enrolled.user.id,
        { newPassword: temporaryPassword },
        clientMeta,
      );

      expect(await login({ ...enrolled.user, password: temporaryPassword }, {}, token)).toEqual({
        kind: "MFA_REQUIRED",
      });
    });

    it("on deactivation, even once the account is active again", async () => {
      const admin = await insertStaffUser(databases.owner, ["ADMIN"]);
      const enrolled = await enrolledUser(["SECRETARY"]);
      const token = await rememberThisBrowser(enrolled);
      const scope = legacyClinicScope(db);

      await updateAdminUser(scope, admin.actor, enrolled.user.id, { isActive: false }, clientMeta);
      await updateAdminUser(scope, admin.actor, enrolled.user.id, { isActive: true }, clientMeta);

      expect(await login(enrolled.user, {}, token)).toEqual({ kind: "MFA_REQUIRED" });
    });

    it("on an MFA reset by a clinic ADMIN", async () => {
      const admin = await enrolledUser(["ADMIN"]);
      const enrolled = await enrolledUser(["PSYCHOLOGIST"]);
      const token = await rememberThisBrowser(enrolled);

      await resetUserMfa(
        legacyClinicScope(db),
        admin.user.actor,
        enrolled.user.id,
        { code: currentCode(admin) },
        clientMeta,
        deps,
      );
      await enroll(enrolled.user);

      expect(await login(enrolled.user, {}, token)).toEqual({ kind: "MFA_REQUIRED" });
    });

    it("on clinic-admin reset-mfa", async () => {
      const enrolled = await enrolledUser();
      const token = await rememberThisBrowser(enrolled);

      await resetPlatformAccountMfa(databases.owner, {
        email: enrolled.user.email,
        source: "test",
      });
      await enroll(enrolled.user);

      expect(await login(enrolled.user, {}, token)).toEqual({ kind: "MFA_REQUIRED" });
    });

    it("on clinic-admin update-account --new-email", async () => {
      const enrolled = await enrolledUser();
      const token = await rememberThisBrowser(enrolled);
      const newEmail = `novo.${enrolled.user.id.slice(-12)}@clinicachang.local`;

      await updatePlatformAccount(databases.owner, {
        email: enrolled.user.email,
        newEmail,
        source: "test",
      });

      expect(await login({ ...enrolled.user, email: newEmail }, {}, token)).toEqual({
        kind: "MFA_REQUIRED",
      });
    });

    it("but not when only the name changes", async () => {
      const enrolled = await enrolledUser();
      const token = await rememberThisBrowser(enrolled);

      await updatePlatformAccount(databases.owner, {
        email: enrolled.user.email,
        fullName: "Nome Atualizado",
        source: "test",
      });

      expect((await login(enrolled.user, {}, token)).kind).toBe("SUCCESS");
    });
  });

  describe("forgetting devices", () => {
    it("forgets one device and audits it, leaving the others", async () => {
      const enrolled = await enrolledUser();
      const first = await rememberThisBrowser(enrolled);
      const second = await rememberThisBrowser(enrolled);
      const devices = await listRememberedDevices(db, enrolled.user.id, clock.now());
      expect(devices).toHaveLength(2);
      // Most recent first: the second browser.
      const [secondDevice] = devices;

      expect(
        await forgetRememberedDevices(db, enrolled.user.id, secondDevice?.id ?? "", clientMeta),
      ).toBe(1);

      expect(await login(enrolled.user, {}, second)).toEqual({ kind: "MFA_REQUIRED" });
      expect((await login(enrolled.user, {}, first)).kind).toBe("SUCCESS");
      expect(await auditActionsFor(enrolled.user.id)).toContain("MFA_REMEMBERED_DEVICE_FORGOTTEN");
    });

    it("forgets every device of the account, and only of that account", async () => {
      const enrolled = await enrolledUser();
      const other = await enrolledUser();
      const tokens = [await rememberThisBrowser(enrolled), await rememberThisBrowser(enrolled)];
      const otherToken = await rememberThisBrowser(other);

      expect(await forgetRememberedDevices(db, enrolled.user.id, null, clientMeta)).toBe(2);

      for (const token of tokens) {
        expect(await login(enrolled.user, {}, token)).toEqual({ kind: "MFA_REQUIRED" });
      }
      expect((await login(other.user, {}, otherToken)).kind).toBe("SUCCESS");
    });

    it("does not forget another account's device", async () => {
      const enrolled = await enrolledUser();
      const intruder = await enrolledUser();
      const token = await rememberThisBrowser(enrolled);
      const [device] = await listRememberedDevices(db, enrolled.user.id, clock.now());

      expect(
        await forgetRememberedDevices(db, intruder.user.id, device?.id ?? "", clientMeta),
      ).toBe(0);
      expect((await login(enrolled.user, {}, token)).kind).toBe("SUCCESS");
    });
  });

  describe("concurrency", () => {
    it("remembers two browsers that log in at the same time", async () => {
      const enrolled = await enrolledUser();

      const outcomes = await Promise.all([
        login(enrolled.user, { totpCode: currentCode(enrolled), rememberDevice: true }),
        login(enrolled.user, {
          recoveryCode: enrolled.recoveryCodes[1] ?? "",
          rememberDevice: true,
        }),
      ]);

      expect(outcomes.map((outcome) => outcome.kind)).toEqual(["SUCCESS", "SUCCESS"]);
      expect(await listRememberedDevices(db, enrolled.user.id, clock.now())).toHaveLength(2);
    });

    it("leaves no device behind when remembering races a password change", async () => {
      const enrolled = await enrolledUser();
      const newPassword = "Nova-Senha-Concorrente-2026";

      const [outcome] = await Promise.all([
        login(enrolled.user, { totpCode: currentCode(enrolled), rememberDevice: true }),
        changeOwnPassword(
          enrolled.user.actor,
          "",
          { currentPassword: enrolled.user.password, newPassword },
          clientMeta,
          db,
        ),
      ]);

      expect(["SUCCESS", "INVALID_CREDENTIALS"]).toContain(outcome.kind);
      expect(await listRememberedDevices(db, enrolled.user.id, clock.now())).toEqual([]);
    });

    it("either skips the code or asks for it when a login races forgetting its device", async () => {
      const enrolled = await enrolledUser();
      const token = await rememberThisBrowser(enrolled);

      const [outcome, forgotten] = await Promise.all([
        login(enrolled.user, {}, token),
        forgetRememberedDevices(db, enrolled.user.id, null, clientMeta),
      ]);

      expect(["SUCCESS", "MFA_REQUIRED"]).toContain(outcome.kind);
      expect(forgotten).toBe(1);
      expect(await login(enrolled.user, {}, token)).toEqual({ kind: "MFA_REQUIRED" });
    });

    it("forgets a device once when two requests forget it together", async () => {
      const enrolled = await enrolledUser();
      await rememberThisBrowser(enrolled);
      const [device] = await listRememberedDevices(db, enrolled.user.id, clock.now());

      const counts = await Promise.all([
        forgetRememberedDevices(db, enrolled.user.id, device?.id ?? "", clientMeta),
        forgetRememberedDevices(db, enrolled.user.id, device?.id ?? "", clientMeta),
      ]);

      expect([...counts].sort()).toEqual([0, 1]);
    });
  });
});
