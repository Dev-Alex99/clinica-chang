import { randomBytes } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auditLogs, userTermsAcceptances, users } from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import { loginWithPassword } from "@/lib/auth/login-service";
import { confirmMfaEnrollment, startMfaEnrollment } from "@/lib/auth/mfa/mfa-service";
import type { MfaDependencies } from "@/lib/auth/mfa/mfa-service";
import { createMfaTestDependencies, createTestClock } from "@/lib/auth/mfa/test-fixtures";
import { decodeBase32, totpCodeAt } from "@/lib/auth/mfa/totp";
import { hashPassword } from "@/lib/auth/password";
import { changeOwnPassword } from "@/lib/auth/password-change-service";
import {
  getSessionActor,
  resolveSessionContext,
  selectActiveClinic,
  SESSION_COOKIE_NAME,
} from "@/lib/auth/session";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { acceptClinicInvitation } from "@/lib/invitations/invitation-acceptance";
import { CURRENT_PLATFORM_TERMS_VERSION } from "@/lib/privacy/platform-terms-content";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { TestClinic, TestDatabases } from "@/test/test-clinic";
import { acceptPlatformTerms, getTermsAcceptanceGateState } from "./terms-acceptance-service";

const clientMeta: RequestClientMetadata = {
  ipAddress: "203.0.113.10",
  userAgent: "vitest-terms-acceptance",
};

interface UnacceptedAccount {
  readonly id: string;
  readonly email: string;
  readonly password: string;
}

describe("Platform Terms of Use acceptance gate (LGPD ticket 6)", () => {
  let databases: TestDatabases;
  const clock = createTestClock();
  let deps: MfaDependencies;
  let clinicA: TestClinic;
  let clinicB: TestClinic;

  beforeAll(async () => {
    databases = openTestDatabases();
    deps = createMfaTestDependencies(databases.app, clock);
    clinicA = await createTestClinic(databases);
    clinicB = await createTestClinic(databases);
  });

  afterAll(async () => {
    await databases.end();
  });

  async function createUnacceptedAccount(options?: {
    readonly mustChangePassword?: boolean;
  }): Promise<UnacceptedAccount> {
    const id = generateUuidV7();
    const email = `termos.${randomBytes(6).toString("hex")}@clinicachang.local`;
    const password = `Senha-Termos-${randomBytes(4).toString("hex")}!`;
    await databases.owner.insert(users).values({
      id,
      email,
      passwordHash: await hashPassword(password),
      fullName: "Profissional Sem Termos",
      mustChangePassword: options?.mustChangePassword ?? false,
    });
    return { id, email, password };
  }

  async function signIn(account: UnacceptedAccount, password = account.password) {
    const outcome = await loginWithPassword(
      { identifier: account.email, password, unlockCurrentSession: false },
      { currentSessionToken: "", clientMeta },
      deps,
    );
    if (outcome.kind !== "SUCCESS") {
      throw new Error(`Expected SUCCESS login, got ${outcome.kind}`);
    }
    return outcome;
  }

  function apiRequest(token: string): NextRequest {
    return new NextRequest("http://localhost/api/v1/patients", {
      method: "GET",
      headers: new Headers({ cookie: `${SESSION_COOKIE_NAME}=${token}` }),
    });
  }

  it("blocks an unaccepted account with 403 TERMS_ACCEPTANCE_REQUIRED until it accepts, recording append-only row and platform audit", async () => {
    const account = await createUnacceptedAccount();
    await clinicA.fixtures.member(account.id, { roles: ["SECRETARY"] });

    const login = await signIn(account);
    expect(login.termsAcceptanceRequired).toBe(true);
    const token = login.session.token;

    // Session and tenant API gate block before acceptance.
    expect((await resolveSessionContext(token, { db: databases.app })).kind).toBe(
      "TERMS_ACCEPTANCE_REQUIRED",
    );
    expect(await getSessionActor(token, { db: databases.app })).toBeNull();
    expect(await selectActiveClinic(token, clinicA.clinicId, clientMeta, databases.app)).toEqual({
      kind: "TERMS_ACCEPTANCE_REQUIRED",
    });
    expect(
      await acceptClinicInvitation(token, { code: "FAKE-CODE-123" }, clientMeta, {
        db: databases.app,
        limiter: () =>
          Promise.resolve({ allowed: true, count: 1, remaining: 9, retryAfterSeconds: 0 }),
        clock: clock.now,
      }),
    ).toEqual({ kind: "TERMS_ACCEPTANCE_REQUIRED" });

    const blockedTenant = await requireTenantContext(apiRequest(token), databases.app);
    expect(blockedTenant.ok).toBe(false);
    if (!blockedTenant.ok) {
      expect(blockedTenant.response.status).toBe(403);
      expect(await blockedTenant.response.json()).toEqual({
        error: {
          code: "TERMS_ACCEPTANCE_REQUIRED",
          message: "É necessário aceitar os Termos de Uso da Plataforma para continuar.",
        },
      });
    }

    // Opt-in flows still see the session.
    expect(
      (
        await resolveSessionContext(token, {
          db: databases.app,
          includePendingTermsAcceptance: true,
        })
      ).kind,
    ).toBe("ACTIVE");
    expect(await getTermsAcceptanceGateState(token, null, { db: databases.app })).toEqual({
      kind: "PENDING",
      userId: account.id,
    });

    // Accepting records the row + platform audit and unblocks the session.
    const accepted = await acceptPlatformTerms(
      token,
      {
        version: CURRENT_PLATFORM_TERMS_VERSION,
        accepted: true,
        nextPath: "/recepcao/agenda/semana",
      },
      clientMeta,
      { db: databases.app },
    );
    expect(accepted).toEqual({
      kind: "ACCEPTED",
      termsVersion: CURRENT_PLATFORM_TERMS_VERSION,
      alreadyAccepted: false,
      mustChangePassword: false,
      needsClinicSelection: false,
      mfaSetupRequired: false,
      nextPath: "/recepcao/agenda/semana",
    });

    const storedRows = await databases.owner
      .select()
      .from(userTermsAcceptances)
      .where(eq(userTermsAcceptances.userId, account.id));
    expect(storedRows).toHaveLength(1);
    expect(storedRows[0]).toMatchObject({
      userId: account.id,
      termsVersion: CURRENT_PLATFORM_TERMS_VERSION,
      ipAddress: "203.0.113.10",
      userAgent: "vitest-terms-acceptance",
    });

    const auditRows = await databases.owner
      .select({
        clinicId: auditLogs.clinicId,
        actorId: auditLogs.actorId,
        action: auditLogs.action,
        resourceType: auditLogs.resourceType,
        resourceId: auditLogs.resourceId,
        metadata: auditLogs.metadata,
      })
      .from(auditLogs)
      .where(and(eq(auditLogs.actorId, account.id), eq(auditLogs.action, "USER_TERMS_ACCEPTED")));
    expect(auditRows).toEqual([
      {
        clinicId: null,
        actorId: account.id,
        action: "USER_TERMS_ACCEPTED",
        resourceType: "platform_terms",
        resourceId: storedRows[0]?.id ?? null,
        metadata: {
          userId: account.id,
          termsVersion: CURRENT_PLATFORM_TERMS_VERSION,
        },
      },
    ]);
    // Zero PII in audit metadata.
    expect(JSON.stringify(auditRows[0]?.metadata)).not.toContain("@");
    expect(JSON.stringify(auditRows[0]?.metadata)).not.toContain("Profissional");

    // Idempotent duplicate acceptance writes no second row or second audit entry.
    const duplicate = await acceptPlatformTerms(
      token,
      { version: CURRENT_PLATFORM_TERMS_VERSION, accepted: true, nextPath: "//evil.example" },
      clientMeta,
      { db: databases.app },
    );
    expect(duplicate).toMatchObject({
      kind: "ACCEPTED",
      alreadyAccepted: true,
      nextPath: "/recepcao",
    });
    const afterDuplicateAudits = await databases.owner
      .select({ id: auditLogs.id })
      .from(auditLogs)
      .where(and(eq(auditLogs.actorId, account.id), eq(auditLogs.action, "USER_TERMS_ACCEPTED")));
    expect(afterDuplicateAudits).toHaveLength(1);

    // Session is now unblocked and subsequent login sees termsAcceptanceRequired: false.
    expect((await requireTenantContext(apiRequest(token), databases.app)).ok).toBe(true);
    expect((await signIn(account)).termsAcceptanceRequired).toBe(false);
    expect(await getTermsAcceptanceGateState(token, "/recepcao", { db: databases.app })).toEqual({
      kind: "ALREADY_ACCEPTED",
      nextPath: "/recepcao",
    });
  });

  it("re-gates an already-accepted user when the required Platform Terms version is bumped", async () => {
    const account = await createUnacceptedAccount();
    await clinicA.fixtures.member(account.id, { roles: ["SECRETARY"] });
    const token = (await signIn(account)).session.token;

    expect(
      await acceptPlatformTerms(
        token,
        { version: CURRENT_PLATFORM_TERMS_VERSION, accepted: true },
        clientMeta,
        { db: databases.app },
      ),
    ).toMatchObject({ kind: "ACCEPTED" });
    expect((await requireTenantContext(apiRequest(token), databases.app)).ok).toBe(true);

    // Simulate bumping CURRENT_PLATFORM_TERMS_VERSION to a newer revision.
    const bumpedVersion = "0.2-2027-01-15";
    expect(
      (
        await resolveSessionContext(token, {
          db: databases.app,
          requiredTermsVersion: bumpedVersion,
        })
      ).kind,
    ).toBe("TERMS_ACCEPTANCE_REQUIRED");

    const reGated = await requireTenantContext(apiRequest(token), databases.app, bumpedVersion);
    expect(reGated.ok).toBe(false);
    if (!reGated.ok) {
      expect(reGated.response.status).toBe(403);
      expect(await reGated.response.json()).toMatchObject({
        error: { code: "TERMS_ACCEPTANCE_REQUIRED" },
      });
    }

    // Submitting the old version is rejected against the bumped required version.
    expect(
      await acceptPlatformTerms(
        token,
        { version: CURRENT_PLATFORM_TERMS_VERSION, accepted: true },
        clientMeta,
        { db: databases.app, requiredVersion: bumpedVersion },
      ),
    ).toEqual({ kind: "VERSION_MISMATCH" });

    // Accepting the bumped version creates a second append-only row and unblocks again.
    expect(
      await acceptPlatformTerms(token, { version: bumpedVersion, accepted: true }, clientMeta, {
        db: databases.app,
        requiredVersion: bumpedVersion,
      }),
    ).toMatchObject({ kind: "ACCEPTED", termsVersion: bumpedVersion, alreadyAccepted: false });

    const versions = (
      await databases.owner
        .select({ termsVersion: userTermsAcceptances.termsVersion })
        .from(userTermsAcceptances)
        .where(eq(userTermsAcceptances.userId, account.id))
        .orderBy(userTermsAcceptances.acceptedAt)
    ).map((row) => row.termsVersion);
    expect(versions).toEqual([CURRENT_PLATFORM_TERMS_VERSION, bumpedVersion]);
    expect((await requireTenantContext(apiRequest(token), databases.app, bumpedVersion)).ok).toBe(
      true,
    );
  });

  it("enforces append-only immutability on user_terms_acceptances via DB trigger (UPDATE and DELETE refused)", async () => {
    const account = await createUnacceptedAccount();
    await clinicA.fixtures.member(account.id, { roles: ["SECRETARY"] });
    const token = (await signIn(account)).session.token;

    await acceptPlatformTerms(
      token,
      { version: CURRENT_PLATFORM_TERMS_VERSION, accepted: true },
      clientMeta,
      { db: databases.app },
    );

    // Even the schema owner cannot UPDATE or DELETE rows in user_terms_acceptances.
    const updateError: unknown = await databases.owner
      .update(userTermsAcceptances)
      .set({ termsVersion: "tampered-version" })
      .where(eq(userTermsAcceptances.userId, account.id))
      .catch((error: unknown) => error);
    expect(updateError).toBeInstanceOf(Error);
    expect(
      `${updateError instanceof Error ? updateError.message : ""} ${updateError instanceof Error && updateError.cause instanceof Error ? updateError.cause.message : ""}`,
    ).toMatch(/append-only|immutable/i);

    const deleteError: unknown = await databases.owner
      .delete(userTermsAcceptances)
      .where(eq(userTermsAcceptances.userId, account.id))
      .catch((error: unknown) => error);
    expect(deleteError).toBeInstanceOf(Error);
    expect(
      `${deleteError instanceof Error ? deleteError.message : ""} ${deleteError instanceof Error && deleteError.cause instanceof Error ? deleteError.cause.message : ""}`,
    ).toMatch(/append-only|immutable/i);

    // The app role also cannot UPDATE or DELETE (least privilege + trigger).
    await expect(
      databases.app
        .update(userTermsAcceptances)
        .set({ termsVersion: "tampered-version" })
        .where(eq(userTermsAcceptances.userId, account.id)),
    ).rejects.toThrow();
    await expect(
      databases.app.delete(userTermsAcceptances).where(eq(userTermsAcceptances.userId, account.id)),
    ).rejects.toThrow();
  });

  it("enforces strict gate order end-to-end: trocar-senha -> aceitar-termos -> selecionar-clinica -> configurar-mfa -> active", async () => {
    const account = await createUnacceptedAccount({ mustChangePassword: true });
    await clinicA.fixtures.member(account.id, { roles: ["DOCTOR"], councilType: "CRM" });
    await clinicB.fixtures.member(account.id, { roles: ["SECRETARY"] });

    // 1. Login: temporary password owed, terms owed, two clinics (no active clinic yet).
    const login = await signIn(account);
    expect(login.mustChangePassword).toBe(true);
    expect(login.termsAcceptanceRequired).toBe(true);
    expect(login.clinic).toBeNull();
    const token = login.session.token;

    // Gate 1 (trocar-senha): terms page and terms API refuse until password is changed.
    expect(await getTermsAcceptanceGateState(token, null, { db: databases.app })).toEqual({
      kind: "PASSWORD_CHANGE_REQUIRED",
    });
    expect(
      await acceptPlatformTerms(
        token,
        { version: CURRENT_PLATFORM_TERMS_VERSION, accepted: true },
        clientMeta,
        { db: databases.app },
      ),
    ).toEqual({ kind: "PASSWORD_CHANGE_REQUIRED" });

    // Complete Gate 1: replace temporary password.
    const changed = await changeOwnPassword(
      {
        userId: account.id,
        roles: [],
        professionalId: null,
        councilType: null,
        councilNumber: null,
      },
      token,
      { currentPassword: account.password, newPassword: "NovaSenhaSegura!2026" },
      clientMeta,
      databases.app,
    );
    expect(changed).toBe(true);

    // Gate 2 (aceitar-termos): clinic selection and MFA cannot proceed before accepting terms.
    expect(
      (
        await resolveSessionContext(token, {
          db: databases.app,
          includePendingMfaEnrollment: true,
        })
      ).kind,
    ).toBe("TERMS_ACCEPTANCE_REQUIRED");
    expect(await selectActiveClinic(token, clinicA.clinicId, clientMeta, databases.app)).toEqual({
      kind: "TERMS_ACCEPTANCE_REQUIRED",
    });
    expect(await getTermsAcceptanceGateState(token, null, { db: databases.app })).toEqual({
      kind: "PENDING",
      userId: account.id,
    });

    // Complete Gate 2: accept terms -> next gate is selecionar-clinica.
    const accepted = await acceptPlatformTerms(
      token,
      { version: CURRENT_PLATFORM_TERMS_VERSION, accepted: true },
      clientMeta,
      { db: databases.app },
    );
    expect(accepted).toMatchObject({
      kind: "ACCEPTED",
      mustChangePassword: false,
      needsClinicSelection: true,
      nextPath: "/selecionar-clinica",
    });

    // Gate 3 (selecionar-clinica): resolveSessionContext is NO_CLINIC.
    expect((await resolveSessionContext(token, { db: databases.app })).kind).toBe("NO_CLINIC");

    // Complete Gate 3: select clinicA (DOCTOR role -> MFA required).
    const selected = await selectActiveClinic(token, clinicA.clinicId, clientMeta, databases.app);
    expect(selected).toMatchObject({ kind: "SELECTED", mfaSetupRequired: true });

    // Gate 4 (configurar-mfa): resolveSessionContext is MFA_ENROLLMENT_REQUIRED.
    expect((await resolveSessionContext(token, { db: databases.app })).kind).toBe(
      "MFA_ENROLLMENT_REQUIRED",
    );

    // Complete Gate 4: enroll TOTP.
    const doctorActor = {
      userId: account.id,
      roles: ["DOCTOR"] as const,
      isActive: true,
      professionalId: null,
      councilType: null,
      councilNumber: null,
    };
    const { secret } = await startMfaEnrollment(doctorActor, deps);
    clock.advanceSeconds(30);
    await confirmMfaEnrollment(
      doctorActor,
      { code: totpCodeAt(decodeBase32(secret), clock.unixSeconds()) },
      { currentSessionToken: token, clientMeta },
      deps,
    );

    // All 4 gates cleared -> session is ACTIVE and tenant context succeeds.
    const active = await resolveSessionContext(token, { db: databases.app });
    expect(active.kind).toBe("ACTIVE");
    const tenant = await requireTenantContext(apiRequest(token), databases.app);
    expect(tenant.ok && tenant.clinicId).toBe(clinicA.clinicId);
  });
});
