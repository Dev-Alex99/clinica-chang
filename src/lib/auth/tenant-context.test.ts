import { randomBytes } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auditLogs, clinics, userRoles, userTermsAcceptances, users } from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import { confirmMfaEnrollment, startMfaEnrollment } from "@/lib/auth/mfa/mfa-service";
import type { MfaDependencies } from "@/lib/auth/mfa/mfa-service";
import { createMfaTestDependencies, createTestClock } from "@/lib/auth/mfa/test-fixtures";
import { decodeBase32, totpCodeAt } from "@/lib/auth/mfa/totp";
import { hashPassword } from "@/lib/auth/password";
import { canAccessResource } from "@/lib/auth/rbac";
import { selectActiveClinic } from "@/lib/auth/session";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { CURRENT_PLATFORM_TERMS_VERSION } from "@/lib/privacy/platform-terms-content";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { TestClinic, TestDatabases } from "@/test/test-clinic";
import { loginWithPassword } from "./login-service";
import type { PasswordLoginInput } from "./login-service";
import { requireTenantContext } from "./tenant-context";

const clientMeta: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-tenant-context",
};

interface Account {
  readonly id: string;
  readonly email: string;
  readonly password: string;
}

describe("identity across clinics: login, active clinic and the request seam", () => {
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

  /** A global account (identity table) with a real password and no clinic yet. */
  async function createAccount(
    email = `conta.${randomBytes(6).toString("hex")}@clinicachang.local`,
    options: { readonly acceptTerms?: boolean } = {},
  ): Promise<Account> {
    const id = generateUuidV7();
    const password = `Senha-Teste-${randomBytes(4).toString("hex")}`;
    await databases.owner.insert(users).values({
      id,
      email,
      passwordHash: await hashPassword(password),
      fullName: "Profissional Multiclínica",
    });
    if (options.acceptTerms !== false) {
      await databases.owner.insert(userTermsAcceptances).values({
        userId: id,
        termsVersion: CURRENT_PLATFORM_TERMS_VERSION,
      });
    }
    return { id, email, password };
  }

  function login(account: Account, extra: Partial<PasswordLoginInput> = {}) {
    return loginWithPassword(
      {
        identifier: account.email,
        password: account.password,
        unlockCurrentSession: false,
        ...extra,
      },
      { currentSessionToken: "", clientMeta },
      deps,
    );
  }

  async function signedInToken(
    account: Account,
    extra: Partial<PasswordLoginInput> = {},
  ): Promise<string> {
    const outcome = await login(account, extra);
    if (outcome.kind !== "SUCCESS") {
      throw new Error(`expected SUCCESS, got ${outcome.kind}`);
    }
    return outcome.session.token;
  }

  function apiRequest(
    token: string,
    init: { readonly method?: string; readonly clinicId?: string } = {},
  ) {
    const headers = new Headers({ cookie: `cc_session=${token}` });
    if (init.clinicId !== undefined) {
      headers.set("X-Clinic-Id", init.clinicId);
    }
    return new NextRequest("http://localhost/api/v1/patients", {
      method: init.method ?? "GET",
      headers,
    });
  }

  async function errorCodeOf(response: Response): Promise<unknown> {
    const body: unknown = await response.json();
    return typeof body === "object" && body !== null && "error" in body ? body.error : body;
  }

  async function doctorInAAndSecretaryInB(): Promise<Account> {
    const account = await createAccount();
    await clinicA.fixtures.member(account.id, { roles: ["DOCTOR"], councilType: "CRM" });
    await clinicB.fixtures.member(account.id, { roles: ["SECRETARY"] });
    return account;
  }

  it("lets a user with a single clinic in directly, with that clinic active and its roles", async () => {
    const account = await createAccount();
    await clinicA.fixtures.member(account.id, { roles: ["SECRETARY"] });

    const outcome = await login(account);
    if (outcome.kind !== "SUCCESS") {
      throw new Error(`expected SUCCESS, got ${outcome.kind}`);
    }
    expect(outcome.clinic?.clinicId).toBe(clinicA.clinicId);
    expect(outcome.actor.roles).toEqual(["SECRETARY"]);

    const tenant = await requireTenantContext(apiRequest(outcome.session.token), databases.app);
    expect(tenant.ok && tenant.clinicId).toBe(clinicA.clinicId);
    expect(tenant.ok && tenant.shellClinic.canSwitchClinic).toBe(false);
    expect(tenant.ok && tenant.accountName).toBe("Profissional Multiclínica");
  });

  it("files logins as platform events (no clinic) and the clinic entered at login under that clinic", async () => {
    const account = await createAccount();
    await clinicA.fixtures.member(account.id, { roles: ["SECRETARY"] });

    expect((await login({ ...account, password: "senha-errada-123" })).kind).toBe(
      "INVALID_CREDENTIALS",
    );
    expect((await login(account)).kind).toBe("SUCCESS");

    const events = await databases.owner
      .select({ action: auditLogs.action, clinicId: auditLogs.clinicId })
      .from(auditLogs)
      .where(eq(auditLogs.actorId, account.id))
      .orderBy(auditLogs.createdAt);
    expect(events).toEqual([
      { action: "LOGIN_FAILED", clinicId: null },
      { action: "LOGIN_SUCCESS", clinicId: null },
      { action: "CLINIC_SELECTED", clinicId: clinicA.clinicId },
    ]);
  });

  it("makes a user with two clinics pick one, then answers with that clinic and its roles", async () => {
    const account = await doctorInAAndSecretaryInB();

    const outcome = await login(account);
    if (outcome.kind !== "SUCCESS") {
      throw new Error(`expected SUCCESS, got ${outcome.kind}`);
    }
    expect(outcome.clinic).toBeNull();
    expect(outcome.clinics.map((clinic) => clinic.clinicId).sort()).toEqual(
      [clinicA.clinicId, clinicB.clinicId].sort(),
    );
    const token = outcome.session.token;

    const beforePicking = await requireTenantContext(apiRequest(token), databases.app);
    expect(beforePicking.ok).toBe(false);
    if (!beforePicking.ok) {
      expect(beforePicking.response.status).toBe(409);
      expect(await errorCodeOf(beforePicking.response)).toMatchObject({
        code: "CLINIC_SELECTION_REQUIRED",
      });
    }

    const selected = await selectActiveClinic(token, clinicB.clinicId, clientMeta, databases.app);
    expect(selected).toMatchObject({ kind: "SELECTED", actor: { roles: ["SECRETARY"] } });

    const inB = await requireTenantContext(apiRequest(token), databases.app);
    expect(inB.ok && inB.clinicId).toBe(clinicB.clinicId);
    expect(inB.ok && inB.actor.roles).toEqual(["SECRETARY"]);
    expect(inB.ok && inB.shellClinic.canSwitchClinic).toBe(true);
  });

  it("changes permissions with the clinic: DOCTOR in A, only SECRETARY in B", async () => {
    const account = await doctorInAAndSecretaryInB();
    const token = await signedInToken(account);

    const selectedA = await selectActiveClinic(token, clinicA.clinicId, clientMeta, databases.app);
    expect(selectedA).toMatchObject({ kind: "SELECTED", mfaSetupRequired: true });
    // DOCTOR requires MFA before working in clinic A.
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

    const inA = await requireTenantContext(apiRequest(token), databases.app);
    if (!inA.ok) {
      throw new Error("expected a tenant context in clinic A");
    }
    expect(inA.actor.councilType).toBe("CRM");
    expect(canAccessResource(inA.actor, "clinical_records", "read")).toBe(true);

    await selectActiveClinic(token, clinicB.clinicId, clientMeta, databases.app);
    const inB = await requireTenantContext(apiRequest(token), databases.app);
    if (!inB.ok) {
      throw new Error("expected a tenant context in clinic B");
    }
    expect(inB.actor.professionalId).toBeNull();
    expect(canAccessResource(inB.actor, "clinical_records", "read")).toBe(false);
    expect(canAccessResource(inB.actor, "patients", "create")).toBe(true);
  });

  it("populates shellClinic.voiceDictationEnabled from the active clinic only", async () => {
    const account = await doctorInAAndSecretaryInB();
    const token = await signedInToken(account);

    await selectActiveClinic(token, clinicA.clinicId, clientMeta, databases.app);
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

    const defaultA = await requireTenantContext(apiRequest(token), databases.app);
    expect(defaultA.ok).toBe(true);
    expect(defaultA.ok && defaultA.shellClinic.voiceDictationEnabled).toBe(false);

    await databases.owner
      .update(clinics)
      .set({ voiceDictationEnabled: true })
      .where(eq(clinics.id, clinicA.clinicId));
    try {
      const enabledA = await requireTenantContext(apiRequest(token), databases.app);
      expect(enabledA.ok && enabledA.shellClinic.voiceDictationEnabled).toBe(true);

      await selectActiveClinic(token, clinicB.clinicId, clientMeta, databases.app);
      const stillOffB = await requireTenantContext(apiRequest(token), databases.app);
      expect(stillOffB.ok).toBe(true);
      expect(stillOffB.ok && stillOffB.shellClinic.voiceDictationEnabled).toBe(false);
    } finally {
      await databases.owner
        .update(clinics)
        .set({ voiceDictationEnabled: false })
        .where(eq(clinics.id, clinicA.clinicId));
    }
  });

  it("refuses to activate a clinic the user does not belong to, and keeps the session as it was", async () => {
    const account = await createAccount();
    await clinicA.fixtures.member(account.id, { roles: ["SECRETARY"] });
    const token = await signedInToken(account);

    expect(await selectActiveClinic(token, clinicB.clinicId, clientMeta, databases.app)).toEqual({
      kind: "CLINIC_NOT_AVAILABLE",
    });
    expect(await selectActiveClinic(token, generateUuidV7(), clientMeta, databases.app)).toEqual({
      kind: "CLINIC_NOT_AVAILABLE",
    });
    const tenant = await requireTenantContext(apiRequest(token), databases.app);
    expect(tenant.ok && tenant.clinicId).toBe(clinicA.clinicId);
  });

  it("rejects a login without any active clinic", async () => {
    const withoutMembership = await createAccount();
    expect(await login(withoutMembership)).toEqual({ kind: "NO_ROLES" });

    const suspended = await createTestClinic(databases, { status: "SUSPENDED" });
    const onlyInSuspended = await createAccount();
    await suspended.fixtures.member(onlyInSuspended.id, { roles: ["DOCTOR"] });
    expect(await login(onlyInSuspended)).toEqual({ kind: "NO_ROLES" });
  });

  it("answers 409 to a mutation from a tab of another clinic, and accepts the matching one", async () => {
    const account = await doctorInAAndSecretaryInB();
    const token = await signedInToken(account);
    await selectActiveClinic(token, clinicB.clinicId, clientMeta, databases.app);

    const staleTab = await requireTenantContext(
      apiRequest(token, { method: "POST", clinicId: clinicA.clinicId }),
      databases.app,
    );
    expect(staleTab.ok).toBe(false);
    if (!staleTab.ok) {
      expect(staleTab.response.status).toBe(409);
      expect(await errorCodeOf(staleTab.response)).toMatchObject({
        code: "CLINIC_CONTEXT_CHANGED",
      });
    }

    const withoutHeader = await requireTenantContext(
      apiRequest(token, { method: "PATCH" }),
      databases.app,
    );
    expect(withoutHeader.ok).toBe(false);

    const currentTab = await requireTenantContext(
      apiRequest(token, { method: "DELETE", clinicId: clinicB.clinicId }),
      databases.app,
    );
    expect(currentTab.ok && currentTab.clinicId).toBe(clinicB.clinicId);
  });

  it("leaves the session without a clinic once the membership is removed or the clinic suspended", async () => {
    const account = await createAccount();
    await clinicA.fixtures.member(account.id, { roles: ["SECRETARY"] });
    const token = await signedInToken(account);

    await clinicA.scope.run((tx) => tx.delete(userRoles).where(eq(userRoles.userId, account.id)));
    const removed = await requireTenantContext(apiRequest(token), databases.app);
    expect(!removed.ok && removed.response.status).toBe(409);

    const clinicC = await createTestClinic(databases);
    const member = await createAccount();
    await clinicC.fixtures.member(member.id, { roles: ["DOCTOR"] });
    const memberToken = await signedInToken(member);
    await databases.owner
      .update(clinics)
      .set({ status: "SUSPENDED" })
      .where(eq(clinics.id, clinicC.clinicId));
    const suspended = await requireTenantContext(apiRequest(memberToken), databases.app);
    expect(!suspended.ok && suspended.response.status).toBe(409);
  });

  it("audits every clinic change as CLINIC_SELECTED in the destination clinic only", async () => {
    const account = await doctorInAAndSecretaryInB();
    const token = await signedInToken(account);

    await selectActiveClinic(token, clinicB.clinicId, clientMeta, databases.app);
    await selectActiveClinic(token, clinicA.clinicId, clientMeta, databases.app);
    await selectActiveClinic(token, clinicB.clinicId, clientMeta, databases.app);

    const selectionsIn = (clinic: TestClinic) =>
      clinic.scope.run((tx) =>
        tx
          .select({ clinicId: auditLogs.clinicId })
          .from(auditLogs)
          .where(and(eq(auditLogs.actorId, account.id), eq(auditLogs.action, "CLINIC_SELECTED"))),
      );
    expect(await selectionsIn(clinicB)).toEqual([
      { clinicId: clinicB.clinicId },
      { clinicId: clinicB.clinicId },
    ]);
    expect(await selectionsIn(clinicA)).toEqual([{ clinicId: clinicA.clinicId }]);
  });

  it("keeps the clinic of the tab that signs in again, when the user still belongs to it", async () => {
    const account = await doctorInAAndSecretaryInB();

    const outcome = await login(account, { clinicId: clinicA.clinicId });
    expect(outcome.kind === "SUCCESS" && outcome.clinic?.clinicId).toBe(clinicA.clinicId);

    const outsider = await createAccount();
    await clinicB.fixtures.member(outsider.id, { roles: ["SECRETARY"] });
    const elsewhere = await login(outsider, { clinicId: clinicA.clinicId });
    expect(elsewhere.kind === "SUCCESS" && elsewhere.clinic?.clinicId).toBe(clinicB.clinicId);
  });

  it("signs in only with the full e-mail: a bare user name matches no account, whatever its domain", async () => {
    const localPart = `usuario${randomBytes(5).toString("hex")}`;
    const otherDomain = await createAccount(`${localPart}@outra-clinica.test`);
    await clinicA.fixtures.member(otherDomain.id, { roles: ["SECRETARY"] });
    expect(await login(otherDomain, { identifier: localPart })).toEqual({
      kind: "INVALID_CREDENTIALS",
    });
    expect((await login(otherDomain)).kind).toBe("SUCCESS");

    const formerShortcut = `usuario${randomBytes(5).toString("hex")}`;
    const formerDefaultDomain = await createAccount(`${formerShortcut}@clinicachang.cloud`);
    await clinicA.fixtures.member(formerDefaultDomain.id, { roles: ["SECRETARY"] });
    expect(await login(formerDefaultDomain, { identifier: formerShortcut })).toEqual({
      kind: "INVALID_CREDENTIALS",
    });
    expect((await login(formerDefaultDomain)).kind).toBe("SUCCESS");
  });
});
