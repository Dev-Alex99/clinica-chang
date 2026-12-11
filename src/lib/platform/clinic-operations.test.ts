import { randomBytes } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ClinicId } from "@/db/clinic-id";
import { auditLogs, patientOnboardingLinks, tvDisplayDevices, users } from "@/db/schema";
import { createTenantScope } from "@/db/tenant-scope";
import { loginWithPassword } from "@/lib/auth/login-service";
import { createMfaTestDependencies, createTestClock } from "@/lib/auth/mfa/test-fixtures";
import { changeOwnPassword } from "@/lib/auth/password-change-service";
import { getSessionActor } from "@/lib/auth/session";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { hashOnboardingToken, validateOnboardingToken } from "@/lib/onboarding/onboarding-service";
import { getTvDeviceByToken, hashTvDeviceToken } from "@/lib/painel/tv-device-service";
import { openTestDatabases, verificationPrefixPicker } from "@/test/test-clinic";
import type { TestDatabases } from "@/test/test-clinic";
import { addClinicMember, setClinicStatus, updatePlatformAccount } from "./clinic-operations";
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
});
