import { randomBytes } from "node:crypto";
import { and, eq, isNull, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { ClinicId } from "@/db/clinic-id";
import {
  auditLogs,
  clinicInvitations,
  sessions,
  userMfaRecoveryCodes,
  userRoles,
  userTermsAcceptances,
  users,
} from "@/db/schema";
import { createSession } from "@/lib/auth/session";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { acceptClinicInvitation } from "@/lib/invitations/invitation-acceptance";
import { provisionClinic } from "@/lib/platform/clinic-provisioning";
import { CURRENT_PLATFORM_TERMS_VERSION } from "@/lib/privacy/platform-terms-content";
import { openTestDatabases, verificationPrefixPicker } from "@/test/test-clinic";
import type { TestDatabases } from "@/test/test-clinic";
import { runClinicAdmin } from "./clinic-admin";
import type { ClinicAdminDependencies } from "./clinic-admin";

const clientMeta: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-clinic-admin-members",
};
const CODE_PATTERN = /Invitation code \(shown once\): ([2-9A-HJKMNP-Z]{5}-[2-9A-HJKMNP-Z]{5})/;

function suffix(): string {
  return randomBytes(5).toString("hex");
}

let randomPrefix: () => string;

describe("clinic admin command: members and shared accounts", () => {
  let databases: TestDatabases;
  let stdout: string[];
  let stderr: string[];

  function dependencies(): ClinicAdminDependencies {
    return {
      owner: databases.owner,
      stdout: { write: (text) => stdout.push(text) },
      stderr: { write: (text) => stderr.push(text) },
    };
  }

  async function newClinic(): Promise<{ readonly clinicId: ClinicId; readonly slug: string }> {
    const slug = `membros-${suffix()}`;
    const provisioned = await provisionClinic(databases.owner, {
      slug,
      displayName: `Clínica Membros ${slug}`,
      legalName: `Clínica Membros ${slug} Ltda`,
      cnpj: "11444777000161",
      cnes: "1234567",
      verificationPrefix: randomPrefix(),
      seedTemplate: false,
      source: "test",
    });
    return { clinicId: provisioned.clinicId, slug };
  }

  async function accountId(email: string): Promise<string> {
    const [row] = await databases.owner
      .select({ id: users.id })
      .from(users)
      .where(sql`lower(${users.email}) = ${email}`);
    if (row === undefined) {
      throw new Error("The account does not exist");
    }
    return row.id;
  }

  async function rolesIn(clinicId: ClinicId, userId: string): Promise<string[]> {
    const rows = await databases.owner
      .select({ role: userRoles.role })
      .from(userRoles)
      .where(and(eq(userRoles.clinicId, clinicId), eq(userRoles.userId, userId)));
    return rows.map((row) => row.role).sort();
  }

  async function auditedIn(userId: string, action: string) {
    return databases.owner
      .select({ clinicId: auditLogs.clinicId, metadata: auditLogs.metadata })
      .from(auditLogs)
      .where(and(eq(auditLogs.resourceId, userId), eq(auditLogs.action, action)));
  }

  /** An account with a working second factor, recovery codes and an open session. */
  async function enrollAndSignIn(userId: string): Promise<string> {
    await databases.owner
      .update(users)
      .set({
        mustChangePassword: false,
        mfaEnabled: true,
        mfaSecretEnc: randomBytes(48),
        mfaRequired: true,
      })
      .where(eq(users.id, userId));
    await databases.owner
      .insert(userMfaRecoveryCodes)
      .values({ userId, codeHash: randomBytes(32).toString("hex") });
    return (await createSession(userId, null, null, databases.app)).sessionId;
  }

  async function forceLink(slug: string, email: string, role: string): Promise<number> {
    return runClinicAdmin(
      [
        "add-member",
        "--clinic",
        slug,
        "--email",
        email,
        "--name",
        "Profissional Compartilhada",
        "--role",
        role,
        "--force-link",
      ],
      dependencies(),
    );
  }

  beforeAll(async () => {
    databases = openTestDatabases();
    randomPrefix = await verificationPrefixPicker(databases.owner);
  });

  beforeEach(() => {
    stdout = [];
    stderr = [];
  });

  afterAll(async () => {
    await databases.end();
  });

  it("add-member issues an invitation code and links nothing until the holder accepts it", async () => {
    const clinic = await newClinic();
    const email = `convidada.${suffix()}@clinica.local`;

    const exitCode = await runClinicAdmin(
      [
        "add-member",
        "--clinic",
        clinic.slug,
        "--email",
        email,
        "--name",
        "Convidada Nova",
        "--role",
        "SECRETARY",
      ],
      dependencies(),
    );

    expect(exitCode).toBe(0);
    const output = stdout.join("");
    const code = CODE_PATTERN.exec(output)?.[1] ?? "";
    expect(code).not.toBe("");
    expect(output).toMatch(/New account; temporary password \(shown once\): \S{16}/);
    const userId = await accountId(email);
    expect(await rolesIn(clinic.clinicId, userId)).toEqual([]);
    const invitations = await databases.owner
      .select({ invitedBy: clinicInvitations.invitedBy })
      .from(clinicInvitations)
      .where(
        and(eq(clinicInvitations.clinicId, clinic.clinicId), eq(clinicInvitations.email, email)),
      );
    expect(invitations).toEqual([{ invitedBy: null }]);
    const [invited] = await databases.owner
      .select({ clinicId: auditLogs.clinicId, actorRole: auditLogs.actorRole })
      .from(auditLogs)
      .where(eq(auditLogs.action, "PLATFORM_CLINIC_MEMBER_INVITED"))
      .orderBy(sql`${auditLogs.createdAt} DESC`)
      .limit(1);
    expect(invited).toEqual({ clinicId: clinic.clinicId, actorRole: "PLATFORM" });

    await databases.owner
      .update(users)
      .set({ mustChangePassword: false })
      .where(eq(users.id, userId));
    await databases.owner
      .insert(userTermsAcceptances)
      .values({ userId, termsVersion: CURRENT_PLATFORM_TERMS_VERSION })
      .onConflictDoNothing({
        target: [userTermsAcceptances.userId, userTermsAcceptances.termsVersion],
      });
    const session = await createSession(userId, null, null, databases.app);
    const outcome = await acceptClinicInvitation(session.token, { code }, clientMeta, {
      db: databases.app,
      limiter: () =>
        Promise.resolve({ allowed: true, count: 1, remaining: 1, retryAfterSeconds: 0 }),
      clock: () => new Date(),
    });
    expect(outcome.kind).toBe("ACCEPTED");
    expect(await rolesIn(clinic.clinicId, userId)).toEqual(["SECRETARY"]);
  });

  it("add-member refuses a current member and a new e-mail without a name", async () => {
    const clinic = await newClinic();
    const email = `atual.${suffix()}@clinica.local`;
    expect(await forceLink(clinic.slug, email, "SECRETARY")).toBe(0);

    expect(
      await runClinicAdmin(
        ["add-member", "--clinic", clinic.slug, "--email", email, "--role", "DOCTOR"],
        dependencies(),
      ),
    ).toBe(1);
    expect(stderr.join("")).toContain("User is already a member of the clinic");

    stderr = [];
    expect(
      await runClinicAdmin(
        [
          "add-member",
          "--clinic",
          clinic.slug,
          "--email",
          `sem.nome.${suffix()}@clinica.local`,
          "--role",
          "DOCTOR",
        ],
        dependencies(),
      ),
    ).toBe(1);
    expect(stderr.join("")).toContain(
      "The e-mail has no account yet: give the new account's full name.",
    );
  });

  it("add-member --force-link links an account of another clinic and makes it replace its password and second factor", async () => {
    const first = await newClinic();
    const second = await newClinic();
    const email = `forcada.${suffix()}@clinica.local`;
    expect(await forceLink(first.slug, email, "DOCTOR")).toBe(0);
    const userId = await accountId(email);
    const sessionId = await enrollAndSignIn(userId);
    stdout = [];

    expect(await forceLink(second.slug, email, "SECRETARY")).toBe(0);

    expect(stdout.join("")).toContain("Member linked: roles SECRETARY");
    expect(stdout.join("")).toMatch(/Temporary password \(shown once\): \S{16}/);
    expect(await rolesIn(second.clinicId, userId)).toEqual(["SECRETARY"]);
    const [account] = await databases.owner
      .select({
        mustChangePassword: users.mustChangePassword,
        mfaEnabled: users.mfaEnabled,
        mfaSecretEnc: users.mfaSecretEnc,
      })
      .from(users)
      .where(eq(users.id, userId));
    expect(account).toEqual({ mustChangePassword: true, mfaEnabled: false, mfaSecretEnc: null });
    const [session] = await databases.owner
      .select({ revokedAt: sessions.revokedAt })
      .from(sessions)
      .where(eq(sessions.id, sessionId));
    expect(session?.revokedAt).not.toBeNull();
    expect(await auditedIn(userId, "PLATFORM_CLINIC_MEMBER_FORCE_LINKED")).toContainEqual({
      clinicId: second.clinicId,
      metadata: {
        source: "cli",
        roles: ["SECRETARY"],
        accountCreated: false,
        credentialsReset: true,
      },
    });
  });

  it("reset-mfa clears a shared account's second factor and audits it in every clinic of the account", async () => {
    const first = await newClinic();
    const second = await newClinic();
    const email = `mfa.compartilhada.${suffix()}@clinica.local`;
    expect(await forceLink(first.slug, email, "DOCTOR")).toBe(0);
    expect(await forceLink(second.slug, email, "DOCTOR")).toBe(0);
    const userId = await accountId(email);
    const sessionId = await enrollAndSignIn(userId);
    stdout = [];

    expect(
      await runClinicAdmin(["reset-mfa", "--email", email.toUpperCase()], dependencies()),
    ).toBe(0);

    expect(stdout.join("")).toContain(
      "Second factor reset in 2 clinics; every open session of the account was revoked.",
    );
    const [account] = await databases.owner
      .select({ mfaEnabled: users.mfaEnabled, mfaSecretEnc: users.mfaSecretEnc })
      .from(users)
      .where(eq(users.id, userId));
    expect(account).toEqual({ mfaEnabled: false, mfaSecretEnc: null });
    const codes = await databases.owner
      .select({ id: userMfaRecoveryCodes.id })
      .from(userMfaRecoveryCodes)
      .where(eq(userMfaRecoveryCodes.userId, userId));
    expect(codes).toEqual([]);
    const open = await databases.owner
      .select({ id: sessions.id })
      .from(sessions)
      .where(and(eq(sessions.id, sessionId), isNull(sessions.revokedAt)));
    expect(open).toEqual([]);
    const audited = await auditedIn(userId, "PLATFORM_ACCOUNT_MFA_RESET");
    expect(audited.map((row) => row.clinicId).sort()).toEqual(
      [first.clinicId, second.clinicId].sort(),
    );
    expect(audited[0]?.metadata).toEqual({ source: "cli", revokedSessionsCount: 1 });
  });

  it("reset-mfa refuses an unknown e-mail", async () => {
    expect(
      await runClinicAdmin(
        ["reset-mfa", "--email", `ninguem.${suffix()}@clinica.local`],
        dependencies(),
      ),
    ).toBe(1);
    expect(stderr.join("")).toContain("No account has this e-mail.");
  });
});
