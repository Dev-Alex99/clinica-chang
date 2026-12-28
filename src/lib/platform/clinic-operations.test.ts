import { randomBytes } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ClinicId } from "@/db/clinic-id";
import {
  auditLogs,
  clinicInvitations,
  patientOnboardingLinks,
  tvDisplayDevices,
  users,
} from "@/db/schema";
import { createTenantScope } from "@/db/tenant-scope";
import { loginWithPassword } from "@/lib/auth/login-service";
import { createMfaTestDependencies, createTestClock } from "@/lib/auth/mfa/test-fixtures";
import { changeOwnPassword } from "@/lib/auth/password-change-service";
import { getSessionActor } from "@/lib/auth/session";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { acceptPlatformTerms } from "@/lib/auth/terms-acceptance-service";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { CURRENT_PLATFORM_TERMS_VERSION } from "@/lib/privacy/platform-terms-content";
import { hashOnboardingToken, validateOnboardingToken } from "@/lib/onboarding/onboarding-service";
import { getTvDeviceByToken, hashTvDeviceToken } from "@/lib/painel/tv-device-service";
import { openTestDatabases, verificationPrefixPicker } from "@/test/test-clinic";
import type { TestDatabases } from "@/test/test-clinic";
import { addClinicMember, setClinicStatus, updatePlatformAccount } from "./clinic-operations";
import { inviteClinicMemberAsOperator } from "./clinic-member-operations";
import { provisionClinic } from "./clinic-provisioning";

const clientMeta: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-clinic-operations",
};

function suffix(): string {
  return randomBytes(5).toString("hex");
}

let randomPrefix: () => string;

describe("clinic operations", () => {
  let databases: TestDatabases;
  const clock = createTestClock();

  beforeAll(async () => {
    databases = openTestDatabases();
    randomPrefix = await verificationPrefixPicker(databases.owner);
  });

  afterAll(async () => {
    await databases.end();
  });

  async function newClinic(): Promise<ClinicId> {
    const id = suffix();
    const provisioned = await provisionClinic(databases.owner, {
      slug: `operacoes-${id}`,
      displayName: `Clínica Operações ${id}`,
      legalName: `Clínica Operações ${id} Ltda`,
      cnpj: "11444777000161",
      cnes: "1234567",
      verificationPrefix: randomPrefix(),
      seedTemplate: false,
      source: "test",
    });
    return provisioned.clinicId;
  }

  /** A secretary added by the operator, signed in with the password she chose. Returns her session token. */
  async function signedInSecretary(clinicId: ClinicId): Promise<{ userId: string; token: string }> {
    const email = `secretaria.${suffix()}@clinica.local`;
    const member = await addClinicMember(databases.owner, {
      clinic: clinicId,
      email,
      fullName: "Secretária Nova",
      roles: ["SECRETARY"],
      source: "test",
    });
    const temporaryPassword = member.temporaryPassword ?? "";
    const deps = createMfaTestDependencies(databases.app, clock);
    const login = await loginWithPassword(
      { identifier: email, password: temporaryPassword, unlockCurrentSession: false },
      { currentSessionToken: "", clientMeta },
      deps,
    );
    if (login.kind !== "SUCCESS") {
      throw new Error(`Expected a successful login, got ${login.kind}`);
    }
    const actor = await getSessionActor(login.session.token, {
      db: databases.app,
      includePendingPasswordChange: true,
      includePendingTermsAcceptance: true,
    });
    if (actor === null) {
      throw new Error("Expected the secretary's session to resolve");
    }
    await changeOwnPassword(
      actor,
      login.session.token,
      { currentPassword: temporaryPassword, newPassword: "Secretaria!2026" },
      clientMeta,
      databases.app,
    );
    await acceptPlatformTerms(
      login.session.token,
      { version: CURRENT_PLATFORM_TERMS_VERSION, accepted: true },
      clientMeta,
      { db: databases.app },
    );
    return { userId: member.userId, token: login.session.token };
  }

  function apiRequest(token: string): NextRequest {
    return new NextRequest("http://localhost/api/v1/patients", {
      headers: new Headers({ cookie: `cc_session=${token}` }),
    });
  }

  async function pairedTvToken(clinicId: ClinicId): Promise<string> {
    const rawToken = randomBytes(32).toString("hex");
    await createTenantScope(clinicId, databases.owner).run((tx) =>
      tx.insert(tvDisplayDevices).values({
        deviceTokenHash: hashTvDeviceToken(rawToken),
        status: "PAIRED",
        pairingExpiresAt: new Date(),
        pairedAt: new Date(),
        lastSeenAt: new Date(),
      }),
    );
    return rawToken;
  }

  async function onboardingToken(clinicId: ClinicId, createdByUserId: string): Promise<string> {
    const rawToken = randomBytes(32).toString("base64url");
    await createTenantScope(clinicId, databases.owner).run((tx) =>
      tx.insert(patientOnboardingLinks).values({
        tokenHash: hashOnboardingToken(rawToken),
        createdByUserId,
        expiresAt: new Date(Date.now() + 60 * 60_000),
      }),
    );
    return rawToken;
  }

  it("suspending a clinic takes its members' sessions out of it and voids its public links and TVs; reactivating restores them", async () => {
    const clinicId = await newClinic();
    const secretary = await signedInSecretary(clinicId);
    const tvToken = await pairedTvToken(clinicId);
    const linkToken = await onboardingToken(clinicId, secretary.userId);

    expect((await requireTenantContext(apiRequest(secretary.token), databases.app)).ok).toBe(true);
    expect(await getTvDeviceByToken(tvToken, databases.app)).not.toBeNull();
    await expect(validateOnboardingToken(linkToken, databases.app)).resolves.toBeDefined();

    expect(
      await setClinicStatus(databases.owner, {
        clinic: clinicId,
        status: "SUSPENDED",
        source: "test",
      }),
    ).toEqual({
      changed: true,
    });

    const whileSuspended = await requireTenantContext(apiRequest(secretary.token), databases.app);
    if (whileSuspended.ok) {
      throw new Error("A suspended clinic must not serve requests");
    }
    expect(whileSuspended.response.status).toBe(409);
    expect(await getTvDeviceByToken(tvToken, databases.app)).toBeNull();
    await expect(validateOnboardingToken(linkToken, databases.app)).rejects.toMatchObject({
      reason: "NOT_FOUND",
    });

    await setClinicStatus(databases.owner, { clinic: clinicId, status: "ACTIVE", source: "test" });

    expect((await requireTenantContext(apiRequest(secretary.token), databases.app)).ok).toBe(true);
    expect(await getTvDeviceByToken(tvToken, databases.app)).not.toBeNull();
    await expect(validateOnboardingToken(linkToken, databases.app)).resolves.toBeDefined();

    const audited = await databases.owner
      .select({ action: auditLogs.action, clinicId: auditLogs.clinicId })
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.resourceId, clinicId),
          inArray(auditLogs.action, ["PLATFORM_CLINIC_SUSPENDED", "PLATFORM_CLINIC_REACTIVATED"]),
        ),
      )
      .orderBy(auditLogs.createdAt);
    expect(audited).toEqual([
      { action: "PLATFORM_CLINIC_SUSPENDED", clinicId },
      { action: "PLATFORM_CLINIC_REACTIVATED", clinicId },
    ]);
  });

  it("adds an existing account to another clinic with new credentials but its name, auditing it in that clinic", async () => {
    const firstClinic = await newClinic();
    const secondClinic = await newClinic();
    const email = `compartilhada.${suffix()}@clinica.local`;
    const created = await addClinicMember(databases.owner, {
      clinic: firstClinic,
      email,
      fullName: "Dra. Compartilhada",
      roles: ["DOCTOR"],
      source: "test",
    });
    const [before] = await databases.owner.select().from(users).where(eq(users.id, created.userId));

    const linked = await addClinicMember(databases.owner, {
      clinic: secondClinic,
      email: email.toUpperCase(),
      fullName: "Outro Nome",
      roles: ["DOCTOR", "ADMIN"],
      source: "test",
    });

    expect(linked).toEqual({
      clinicId: secondClinic,
      userId: created.userId,
      temporaryPassword: expect.any(String),
      grantedRoles: ["DOCTOR", "ADMIN"],
    });
    const [after] = await databases.owner.select().from(users).where(eq(users.id, created.userId));
    expect(after?.fullName).toBe("Dra. Compartilhada");
    expect(after?.passwordHash).not.toBe(before?.passwordHash);
    expect(after?.mfaRequired).toBe(true);

    const again = await addClinicMember(databases.owner, {
      clinic: secondClinic,
      email,
      roles: ["SECRETARY"],
      source: "test",
    });
    expect(again.temporaryPassword).toBeNull();
    const [unchanged] = await databases.owner
      .select()
      .from(users)
      .where(eq(users.id, created.userId));
    expect(unchanged?.passwordHash).toBe(after?.passwordHash);
    const memberAudits = await databases.owner
      .select({ clinicId: auditLogs.clinicId })
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.resourceId, created.userId),
          eq(auditLogs.action, "PLATFORM_CLINIC_MEMBER_ADDED"),
        ),
      )
      .orderBy(auditLogs.createdAt);
    expect(memberAudits).toEqual([
      { clinicId: firstClinic },
      { clinicId: secondClinic },
      { clinicId: secondClinic },
    ]);
  });

  it("refuses a new account without a name and a clinic nobody has", async () => {
    const clinicId = await newClinic();
    await expect(
      addClinicMember(databases.owner, {
        clinic: clinicId,
        email: `sem.nome.${suffix()}@clinica.local`,
        roles: ["SECRETARY"],
        source: "test",
      }),
    ).rejects.toMatchObject({ code: "ACCOUNT_NAME_REQUIRED" });
    await expect(
      setClinicStatus(databases.owner, {
        clinic: `inexistente-${suffix()}`,
        status: "SUSPENDED",
        source: "test",
      }),
    ).rejects.toMatchObject({ code: "CLINIC_NOT_FOUND" });
  });

  it("renames a shared account and resets its password, revoking its sessions, as a platform event", async () => {
    const clinicId = await newClinic();
    const secretary = await signedInSecretary(clinicId);
    const [account] = await databases.owner
      .select({ email: users.email })
      .from(users)
      .where(eq(users.id, secretary.userId));

    const updated = await updatePlatformAccount(databases.owner, {
      email: account?.email ?? "",
      fullName: "Secretária Renomeada",
      resetPassword: true,
      source: "test",
    });

    expect(updated.userId).toBe(secretary.userId);
    expect(updated.temporaryPassword).toEqual(expect.any(String));
    expect(await getSessionActor(secretary.token, { db: databases.app })).toBeNull();
    const deps = createMfaTestDependencies(databases.app, clock);
    const login = await loginWithPassword(
      {
        identifier: account?.email ?? "",
        password: updated.temporaryPassword ?? "",
        unlockCurrentSession: false,
      },
      { currentSessionToken: "", clientMeta },
      deps,
    );
    expect(login).toMatchObject({
      kind: "SUCCESS",
      mustChangePassword: true,
      actor: { fullName: "Secretária Renomeada" },
    });
    const audits = await databases.owner
      .select({ clinicId: auditLogs.clinicId })
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.resourceId, secretary.userId),
          eq(auditLogs.action, "PLATFORM_ACCOUNT_UPDATED"),
        ),
      );
    expect(audits).toEqual([{ clinicId: null }]);
  });

  async function accountEmail(userId: string): Promise<string> {
    const [account] = await databases.owner
      .select({ email: users.email })
      .from(users)
      .where(eq(users.id, userId));
    if (account === undefined) {
      throw new Error("Expected the account to exist");
    }
    return account.email;
  }

  async function signIn(identifier: string, password: string) {
    return loginWithPassword(
      { identifier, password, unlockCurrentSession: false },
      { currentSessionToken: "", clientMeta },
      createMfaTestDependencies(databases.app, clock),
    );
  }

  it("changes an account's e-mail, normalised, revoking its sessions and auditing ids only", async () => {
    const clinicId = await newClinic();
    const secretary = await signedInSecretary(clinicId);
    const oldEmail = await accountEmail(secretary.userId);
    const newEmail = `nova.${suffix()}@clinica.local`;
    const pending = await inviteClinicMemberAsOperator(databases.owner, {
      clinic: await newClinic(),
      email: oldEmail,
      roles: ["SECRETARY"],
      source: "test",
    });

    const updated = await updatePlatformAccount(databases.owner, {
      email: oldEmail,
      newEmail: `  ${newEmail.toUpperCase()} `,
      source: "test",
    });

    expect(updated).toEqual({ userId: secretary.userId, temporaryPassword: null });
    expect(await accountEmail(secretary.userId)).toBe(newEmail);
    expect(await getSessionActor(secretary.token, { db: databases.app })).toBeNull();
    expect(await signIn(newEmail, "Secretaria!2026")).toMatchObject({ kind: "SUCCESS" });
    expect(await signIn(oldEmail, "Secretaria!2026")).not.toMatchObject({ kind: "SUCCESS" });
    const invitations = await databases.owner
      .select({ email: clinicInvitations.email })
      .from(clinicInvitations)
      .where(eq(clinicInvitations.clinicId, pending.clinicId));
    expect(invitations).toEqual([{ email: newEmail }]);
    const audits = await databases.owner
      .select({ clinicId: auditLogs.clinicId, metadata: auditLogs.metadata })
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.resourceId, secretary.userId),
          eq(auditLogs.action, "PLATFORM_ACCOUNT_UPDATED"),
        ),
      );
    expect(audits).toEqual([
      {
        clinicId: null,
        metadata: { source: "test", nameChanged: false, passwordReset: false, emailChanged: true },
      },
    ]);
    expect(JSON.stringify(audits)).not.toContain("@");
  });

  it("refuses an e-mail another account uses, changing nothing", async () => {
    const clinicId = await newClinic();
    const first = await signedInSecretary(clinicId);
    const second = await signedInSecretary(clinicId);
    const firstEmail = await accountEmail(first.userId);
    const secondEmail = await accountEmail(second.userId);

    await expect(
      updatePlatformAccount(databases.owner, {
        email: firstEmail,
        newEmail: secondEmail.toUpperCase(),
        fullName: "Nome Que Não Fica",
        source: "test",
      }),
    ).rejects.toMatchObject({ code: "EMAIL_TAKEN" });

    expect(await accountEmail(first.userId)).toBe(firstEmail);
    expect(await getSessionActor(first.token, { db: databases.app })).not.toBeNull();
  });

  it("lets only one of two accounts racing to the same new e-mail take it; the other is refused", async () => {
    const clinicId = await newClinic();
    const first = await signedInSecretary(clinicId);
    const second = await signedInSecretary(clinicId);
    const newEmail = `disputada.${suffix()}@clinica.local`;
    const currentEmails = [await accountEmail(first.userId), await accountEmail(second.userId)];

    const results = await Promise.allSettled(
      currentEmails.map((email) =>
        updatePlatformAccount(databases.owner, { email, newEmail, source: "test" }),
      ),
    );

    const fulfilled = results.filter((result) => result.status === "fulfilled");
    const rejected = results.filter((result) => result.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0]?.reason).toMatchObject({ code: "EMAIL_TAKEN" });
    const emails = [await accountEmail(first.userId), await accountEmail(second.userId)];
    expect(emails.filter((email) => email === newEmail)).toHaveLength(1);
  });

  it("refuses the change when another account takes the e-mail after it was checked", async () => {
    const clinicId = await newClinic();
    const first = await signedInSecretary(clinicId);
    const second = await signedInSecretary(clinicId);
    const firstEmail = await accountEmail(first.userId);
    const newEmail = `tomada.${suffix()}@clinica.local`;

    let change: Promise<unknown> = Promise.resolve(null);
    await databases.owner.transaction(async (tx) => {
      // The other account holds the e-mail uncommitted, so the change's check cannot see it
      // and its update waits on the unique index until this commits.
      await tx.update(users).set({ email: newEmail }).where(eq(users.id, second.userId));
      change = updatePlatformAccount(databases.owner, {
        email: firstEmail,
        newEmail,
        source: "test",
      }).catch((error: unknown) => error);
      await new Promise((resolve) => setTimeout(resolve, 200));
    });

    expect(await change).toMatchObject({ code: "EMAIL_TAKEN" });
    expect(await accountEmail(first.userId)).toBe(firstEmail);
    expect(await accountEmail(second.userId)).toBe(newEmail);
    expect(await getSessionActor(first.token, { db: databases.app })).not.toBeNull();
  });

  it("refuses an e-mail change for an e-mail nobody has", async () => {
    await expect(
      updatePlatformAccount(databases.owner, {
        email: `ninguem.${suffix()}@clinica.local`,
        newEmail: `outra.${suffix()}@clinica.local`,
        source: "test",
      }),
    ).rejects.toMatchObject({ code: "ACCOUNT_NOT_FOUND" });
  });
});
