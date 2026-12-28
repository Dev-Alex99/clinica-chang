import { randomBytes } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auditLogs, sessions, users } from "@/db/schema";
import { inviteClinicMember } from "./invitation-service";
import type { CreateAdminUserInput } from "@/lib/admin/users-service";
import { listUserClinics, resolveClinicActorProfile } from "@/lib/auth/clinic-membership";
import { loginWithPassword } from "@/lib/auth/login-service";
import type { PasswordLoginInput } from "@/lib/auth/login-service";
import { confirmMfaEnrollment, startMfaEnrollment } from "@/lib/auth/mfa/mfa-service";
import type { MfaDependencies } from "@/lib/auth/mfa/mfa-service";
import { createMfaTestDependencies, createTestClock } from "@/lib/auth/mfa/test-fixtures";
import { decodeBase32, totpCodeAt } from "@/lib/auth/mfa/totp";
import { changeOwnPassword } from "@/lib/auth/password-change-service";
import type { AuthActor, Role } from "@/lib/auth/roles";
import { getSessionActor, resolveSessionContext, selectActiveClinic } from "@/lib/auth/session";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { acceptPlatformTerms } from "@/lib/auth/terms-acceptance-service";
import { CURRENT_PLATFORM_TERMS_VERSION } from "@/lib/privacy/platform-terms-content";
import { createPostgresRateLimitStore } from "@/lib/rate-limit/rate-limit-store";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { TestClinic, TestDatabases } from "@/test/test-clinic";
import {
  createInvitationAttemptLimiter,
  INVITATION_ATTEMPT_WINDOW_MS,
  INVITATION_MAX_ATTEMPTS,
} from "./attempt-limiter";
import { acceptClinicInvitation } from "./invitation-acceptance";
import type { InvitationAcceptanceInput, InvitationDependencies } from "./invitation-acceptance";

const clientMeta: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-invitation-acceptance",
};
const TEMPORARY_PASSWORD = "SenhaTemporaria!2026";
const INVITATION_TTL_SECONDS = 72 * 60 * 60;

function actorOf(userId: string, role: Role): AuthActor {
  return {
    userId,
    roles: [role],
    isActive: true,
    professionalId: null,
    councilType: null,
    councilNumber: null,
  };
}

function suffix(): string {
  return randomBytes(5).toString("hex");
}

/** A well-formed code that no invitation was issued with. */
function guessedCode(): string {
  return randomBytes(8).toString("hex").slice(0, 10).toUpperCase();
}

describe("joining a clinic with an invitation code its holder accepts (spec 02, ticket 14)", () => {
  let databases: TestDatabases;
  let clinicA: TestClinic;
  let clinicB: TestClinic;
  let adminA: AuthActor;
  let adminB: AuthActor;
  const clock = createTestClock();
  let loginDeps: MfaDependencies;
  let invitationDeps: InvitationDependencies;

  beforeAll(async () => {
    databases = openTestDatabases();
    clinicA = await createTestClinic(databases);
    clinicB = await createTestClinic(databases);
    adminA = actorOf(await clinicA.fixtures.user({ roles: ["ADMIN"] }), "ADMIN");
    adminB = actorOf(await clinicB.fixtures.user({ roles: ["ADMIN"] }), "ADMIN");
    loginDeps = createMfaTestDependencies(databases.app, clock);
    invitationDeps = {
      db: databases.app,
      limiter: createInvitationAttemptLimiter(
        createPostgresRateLimitStore(databases.app, { now: clock.now }),
      ),
      clock: clock.now,
    };
  });

  afterAll(async () => {
    await databases.end();
  });

  function login(email: string, password: string, extra: Partial<PasswordLoginInput> = {}) {
    return loginWithPassword(
      { identifier: email, password, unlockCurrentSession: false, ...extra },
      { currentSessionToken: "", clientMeta },
      loginDeps,
    );
  }

  async function signIn(email: string, password: string, extra: Partial<PasswordLoginInput> = {}) {
    const outcome = await login(email, password, extra);
    if (outcome.kind !== "SUCCESS") {
      throw new Error(`Expected a session, got ${outcome.kind}`);
    }
    return {
      token: outcome.session.token,
      userId: outcome.actor.userId,
      mustChangePassword: outcome.mustChangePassword,
    };
  }

  function accept(token: string, input: InvitationAcceptanceInput) {
    return acceptClinicInvitation(token, input, clientMeta, invitationDeps);
  }

  async function clinicIdsOf(userId: string): Promise<string[]> {
    return (await listUserClinics(databases.app, userId)).map((clinic) => clinic.clinicId);
  }

  /**
   * A staff account the admin of B created and whose password that admin knows: B's admin signs
   * in with the temporary password, replaces it with one it also knows, and accepts B's code.
   * Uses `SECRETARY` so the account can act in B without enrolling a second factor first.
   */
  async function accountMadeByAdminB() {
    const email = `alvo.${suffix()}@clinicachang.local`;
    const known = `SenhaDoAdminB!${suffix()}`;
    const { invitation } = await inviteClinicMember(
      clinicB.scope,
      adminB,
      {
        identifier: email,
        fullName: "Recepção Alvo",
        password: TEMPORARY_PASSWORD,
        roles: ["SECRETARY"],
      },
      clientMeta,
      { now: clock.now },
    );
    const first = await signIn(email, TEMPORARY_PASSWORD);
    expect(first.mustChangePassword).toBe(true);
    const changed = await changeOwnPassword(
      {
        userId: first.userId,
        roles: [],
        professionalId: null,
        councilType: null,
        councilNumber: null,
      },
      first.token,
      { currentPassword: TEMPORARY_PASSWORD, newPassword: known },
      clientMeta,
      databases.app,
    );
    expect(changed).toBe(true);
    expect(
      await acceptPlatformTerms(
        first.token,
        { version: CURRENT_PLATFORM_TERMS_VERSION, accepted: true },
        clientMeta,
        { db: databases.app },
      ),
    ).toMatchObject({ kind: "ACCEPTED" });
    expect(await accept(first.token, { code: invitation.code })).toMatchObject({
      kind: "ACCEPTED",
    });
    expect(await clinicIdsOf(first.userId)).toEqual([clinicB.clinicId]);
    return { email, password: known, userId: first.userId };
  }

  async function inviteToA(email: string, input: Partial<CreateAdminUserInput> = {}) {
    const { invitation } = await inviteClinicMember(
      clinicA.scope,
      adminA,
      {
        identifier: email,
        fullName: "Nome Qualquer",
        password: "OutraSenha!2026",
        roles: ["SECRETARY"],
        ...input,
      },
      clientMeta,
      { now: clock.now },
    );
    return invitation;
  }

  /** A new account invited to A, signed in with its own password and holding its code. */
  async function newAccountInvitedToA() {
    const email = `nova.${suffix()}@clinicachang.local`;
    const invitation = await inviteToA(email, {
      password: TEMPORARY_PASSWORD,
      fullName: "Recepção Nova",
    });
    const first = await signIn(email, TEMPORARY_PASSWORD);
    expect(first.mustChangePassword).toBe(true);
    const changed = await changeOwnPassword(
      {
        userId: first.userId,
        roles: [],
        professionalId: null,
        councilType: null,
        councilNumber: null,
      },
      first.token,
      { currentPassword: TEMPORARY_PASSWORD, newPassword: `SenhaPropria!${suffix()}` },
      clientMeta,
      databases.app,
    );
    expect(changed).toBe(true);
    expect(
      await acceptPlatformTerms(
        first.token,
        { version: CURRENT_PLATFORM_TERMS_VERSION, accepted: true },
        clientMeta,
        { db: databases.app },
      ),
    ).toMatchObject({ kind: "ACCEPTED" });
    return { token: first.token, userId: first.userId, code: invitation.code };
  }

  it("keeps the admin of B, who knows the password, out of A without the code, and the code does not skip a new password and MFA", async () => {
    const target = await accountMadeByAdminB();
    const invitation = await inviteToA(target.email);

    // Inviting links nothing: the account still works in B only.
    const attacker = await signIn(target.email, target.password);
    expect(await clinicIdsOf(target.userId)).toEqual([clinicB.clinicId]);
    expect(
      await selectActiveClinic(attacker.token, clinicA.clinicId, clientMeta, databases.app),
    ).toEqual({
      kind: "CLINIC_NOT_AVAILABLE",
    });

    // Guessing is refused, then limited; once limited even the right code is refused. Every
    // attempt counts, so the window B's own code was accepted in is left behind first.
    clock.advanceSeconds(INVITATION_ATTEMPT_WINDOW_MS / 1000 + 1);
    for (let attempt = 0; attempt < INVITATION_MAX_ATTEMPTS; attempt += 1) {
      expect((await accept(attacker.token, { code: guessedCode() })).kind).toBe("INVALID_CODE");
    }
    expect((await accept(attacker.token, { code: invitation.code })).kind).toBe("RATE_LIMITED");
    expect(await clinicIdsOf(target.userId)).toEqual([clinicB.clinicId]);
    clock.advanceSeconds(INVITATION_ATTEMPT_WINDOW_MS / 1000 + 1);

    // With the code, but without replacing the password, nothing is accepted.
    expect((await accept(attacker.token, { code: invitation.code })).kind).toBe(
      "NEW_PASSWORD_REQUIRED",
    );
    expect(
      await resolveClinicActorProfile(databases.app, target.userId, clinicA.clinicId),
    ).toBeNull();

    // Accepting replaces the password and clears the second factor: the session must enrol a new
    // one before it works in any clinic, and the password B's admin knew stops working.
    const newPassword = `SenhaNova!${suffix()}`;
    expect(
      await accept(attacker.token, {
        code: invitation.code,
        currentPassword: target.password,
        newPassword,
      }),
    ).toMatchObject({ kind: "ACCEPTED", mfaSetupRequired: true });
    expect((await resolveSessionContext(attacker.token, { db: databases.app })).kind).toBe(
      "MFA_ENROLLMENT_REQUIRED",
    );
    expect(
      await selectActiveClinic(attacker.token, clinicA.clinicId, clientMeta, databases.app),
    ).toMatchObject({
      kind: "SELECTED",
      mfaSetupRequired: true,
    });
    expect(await getSessionActor(attacker.token, { db: databases.app })).toBeNull();
    expect((await login(target.email, target.password)).kind).toBe("INVALID_CREDENTIALS");
    expect((await signIn(target.email, newPassword)).mustChangePassword).toBe(false);
  });

  it("holds a member who owes a second factor to it before any clinic is chosen, so it accepts no code", async () => {
    const target = await accountMadeByAdminB();
    const session = await signIn(target.email, target.password);
    // As after `clinic-admin reset-mfa`: the account-wide mandate stands, and no clinic is active yet.
    await databases.owner
      .update(users)
      .set({ mfaRequired: true, mfaEnabled: false })
      .where(eq(users.id, target.userId));
    await databases.owner
      .update(sessions)
      .set({ activeClinicId: null })
      .where(eq(sessions.userId, target.userId));
    const invitation = await inviteToA(target.email);

    expect((await resolveSessionContext(session.token, { db: databases.app })).kind).toBe(
      "MFA_ENROLLMENT_REQUIRED",
    );
    expect(
      (
        await resolveSessionContext(session.token, {
          db: databases.app,
          includePendingMfaEnrollment: true,
        })
      ).kind,
    ).toBe("NO_CLINIC");
    const newPassword = `SenhaNova!${suffix()}`;
    expect(
      await accept(session.token, {
        code: invitation.code,
        currentPassword: target.password,
        newPassword,
      }),
    ).toEqual({ kind: "MFA_ENROLLMENT_REQUIRED" });
    expect(await clinicIdsOf(target.userId)).toEqual([clinicB.clinicId]);
  });

  it("lets an account with no clinic yet accept its code despite the mandate: it enrols in that clinic", async () => {
    const pending = await newAccountInvitedToA();
    await databases.owner
      .update(users)
      .set({ mfaRequired: true, mfaEnabled: false })
      .where(eq(users.id, pending.userId));

    expect((await resolveSessionContext(pending.token, { db: databases.app })).kind).toBe(
      "NO_CLINIC",
    );
    expect(await accept(pending.token, { code: pending.code })).toMatchObject({
      kind: "ACCEPTED",
      mfaSetupRequired: true,
    });
  });

  it("signs out every other session and replaces a second factor the account already had", async () => {
    const target = await accountMadeByAdminB();
    const enrolling = await signIn(target.email, target.password);
    const enrollmentActor = actorOf(target.userId, "SECRETARY");
    const { secret } = await startMfaEnrollment(enrollmentActor, loginDeps);
    const key = decodeBase32(secret);
    const { recoveryCodes } = await confirmMfaEnrollment(
      enrollmentActor,
      { code: totpCodeAt(key, clock.unixSeconds()) },
      { currentSessionToken: enrolling.token, clientMeta },
      loginDeps,
    );
    clock.advanceSeconds(30);
    const invitation = await inviteToA(target.email);

    // The holder signs in with password and second factor; another session stays open elsewhere.
    expect((await login(target.email, target.password)).kind).toBe("MFA_REQUIRED");
    const holder = await signIn(target.email, target.password, {
      totpCode: totpCodeAt(key, clock.unixSeconds()),
    });
    clock.advanceSeconds(30);
    const elsewhere = await signIn(target.email, target.password, {
      recoveryCode: recoveryCodes[0] ?? "",
    });

    const newPassword = `SenhaNova!${suffix()}`;
    expect(
      await accept(holder.token, {
        code: invitation.code,
        currentPassword: target.password,
        newPassword,
      }),
    ).toMatchObject({ kind: "ACCEPTED", mfaSetupRequired: true });

    expect((await resolveSessionContext(elsewhere.token, { db: databases.app })).kind).toBe(
      "UNAUTHENTICATED",
    );
    const [account] = await databases.owner.select().from(users).where(eq(users.id, target.userId));
    expect(account).toMatchObject({ mfaEnabled: false, mfaSecretEnc: null });
    // The old second factor no longer opens the account: the next login enrols a new one.
    const relogin = await login(target.email, newPassword, {
      recoveryCode: recoveryCodes[1] ?? "",
    });
    expect(relogin).toMatchObject({ kind: "SUCCESS", mfaSetupRequired: true });
  });

  it("accepts a code once, for its own account, before it expires", async () => {
    const owner = await accountMadeByAdminB();
    const other = await accountMadeByAdminB();
    const invitation = await inviteToA(owner.email);

    // Another account holding the code cannot use it.
    const intruder = await signIn(other.email, other.password);
    expect((await accept(intruder.token, { code: invitation.code })).kind).toBe("INVALID_CODE");

    const holder = await signIn(owner.email, owner.password);
    const credentials = { currentPassword: owner.password, newPassword: `SenhaNova!${suffix()}` };
    // Typed as shown to the admin or in lower case with spaces, it is the same code.
    const typed = ` ${invitation.code.toLowerCase()} `;
    expect(await accept(holder.token, { code: typed, ...credentials })).toMatchObject({
      kind: "ACCEPTED",
    });
    // Once accepted, the code is spent: the other account still cannot use it.
    expect((await accept(intruder.token, { code: invitation.code })).kind).toBe("INVALID_CODE");

    // An account that already accepted cannot accept the same code again.
    const newcomer = await newAccountInvitedToA();
    expect(await accept(newcomer.token, { code: newcomer.code })).toMatchObject({
      kind: "ACCEPTED",
    });
    expect((await accept(newcomer.token, { code: newcomer.code })).kind).toBe("INVALID_CODE");

    const late = await accountMadeByAdminB();
    const expiring = await inviteToA(late.email);
    clock.advanceSeconds(INVITATION_TTL_SECONDS + 1);
    const lateSession = await signIn(late.email, late.password);
    expect(
      (
        await accept(lateSession.token, {
          code: expiring.code,
          currentPassword: late.password,
          newPassword: "X!Nova2026abc",
        })
      ).kind,
    ).toBe("INVALID_CODE");
    expect(await clinicIdsOf(late.userId)).toEqual([clinicB.clinicId]);
  });

  it("lets a new account sign in only to accept its invitation, after replacing the temporary password", async () => {
    const email = `nova.${suffix()}@clinicachang.local`;
    const invitation = await inviteToA(email, {
      password: TEMPORARY_PASSWORD,
      fullName: "Recepção Nova",
    });
    const first = await signIn(email, TEMPORARY_PASSWORD);
    expect(first.mustChangePassword).toBe(true);

    // The temporary password belongs to the admin who typed it: it must be replaced first.
    expect((await accept(first.token, { code: invitation.code })).kind).toBe("UNAUTHENTICATED");
    await changeOwnPassword(
      {
        userId: first.userId,
        roles: [],
        professionalId: null,
        councilType: null,
        councilNumber: null,
      },
      first.token,
      { currentPassword: TEMPORARY_PASSWORD, newPassword: `SenhaPropria!${suffix()}` },
      clientMeta,
      databases.app,
    );
    expect(
      await acceptPlatformTerms(
        first.token,
        { version: CURRENT_PLATFORM_TERMS_VERSION, accepted: true },
        clientMeta,
        { db: databases.app },
      ),
    ).toMatchObject({ kind: "ACCEPTED" });

    expect(await accept(first.token, { code: invitation.code })).toMatchObject({
      kind: "ACCEPTED",
      clinic: { clinicId: clinicA.clinicId },
      mfaSetupRequired: false,
    });
    expect(await getSessionActor(first.token, { db: databases.app })).toMatchObject({
      userId: first.userId,
      roles: ["SECRETARY"],
    });
    const accepted = await clinicA.scope.run((tx) =>
      tx
        .select({ id: auditLogs.id })
        .from(auditLogs)
        .where(
          and(eq(auditLogs.actorId, first.userId), eq(auditLogs.action, "INVITATION_ACCEPTED")),
        ),
    );
    expect(accepted).toHaveLength(1);
  });

  it("refuses to sign in an account with no clinic and no pending invitation", async () => {
    const email = `sem.${suffix()}@clinicachang.local`;
    await inviteToA(email, { password: TEMPORARY_PASSWORD });
    // The invitation is the only way in for an account without a clinic; once it expires, so does the login.
    clock.advanceSeconds(INVITATION_TTL_SECONDS + 1);
    expect((await login(email, TEMPORARY_PASSWORD)).kind).toBe("NO_ROLES");
  });
});
