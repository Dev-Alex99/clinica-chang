import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auditLogs, clinicInvitations, users } from "@/db/schema";
import { AdminUserConflictError, listAdminUsers } from "@/lib/admin/users-service";
import { AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor, Role } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { TestClinic, TestDatabases } from "@/test/test-clinic";
import { inviteClinicMember } from "./invitation-service";

const clientMeta: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-invitation-service",
};
const PASSWORD = "SenhaInicial!2026";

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

/** The response with the values that differ on every call (the code, the expiry) blanked out. */
function shapeOf(response: unknown): string {
  return JSON.stringify(response, (key, value: unknown) =>
    key === "code" || key === "expiresAt" || key === "email" ? typeof value : value,
  );
}

describe("adding a member by email issues an invitation and links nothing (clinica_chang_app)", () => {
  let databases: TestDatabases;
  let clinicA: TestClinic;
  let clinicB: TestClinic;
  let adminA: AuthActor;
  let memberOfB: { readonly id: string; readonly email: string };

  beforeAll(async () => {
    databases = openTestDatabases();
    clinicA = await createTestClinic(databases);
    clinicB = await createTestClinic(databases);
    adminA = actorOf(await clinicA.fixtures.user({ roles: ["ADMIN"] }), "ADMIN");
    const id = await clinicB.fixtures.user({ roles: ["DOCTOR"] });
    const [account] = await databases.owner
      .select({ email: users.email })
      .from(users)
      .where(eq(users.id, id));
    memberOfB = { id, email: account?.email ?? "" };
  });

  afterAll(async () => {
    await databases.end();
  });

  function invite(identifier: string) {
    return inviteClinicMember(
      clinicA.scope,
      adminA,
      { identifier, fullName: "Nome Digitado", password: PASSWORD, roles: ["SECRETARY"] },
      clientMeta,
    );
  }

  it("answers the same whether or not the email has an account, and names nobody", async () => {
    const forExisting = await invite(memberOfB.email);
    const forNew = await invite(`nova.${suffix()}@clinicachang.local`);

    expect(shapeOf(forExisting)).toBe(shapeOf(forNew));
    expect(forExisting.invitation.email).toBe(memberOfB.email.toLowerCase());
    expect(JSON.stringify(forExisting)).not.toContain(memberOfB.id);
    expect(forExisting.invitation.code).toMatch(/^[2-9A-HJKMNP-Z]{5}-[2-9A-HJKMNP-Z]{5}$/);
    expect(forExisting.invitation.expiresAt.getTime() - Date.now()).toBeGreaterThan(
      71 * 60 * 60 * 1000,
    );
    expect(forExisting.invitation.expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(
      72 * 60 * 60 * 1000,
    );
  });

  it("links nothing and leaves the existing account untouched until its holder accepts", async () => {
    const [before] = await databases.owner.select().from(users).where(eq(users.id, memberOfB.id));
    await invite(memberOfB.email);

    expect((await listAdminUsers(clinicA.scope, adminA)).map((user) => user.id)).not.toContain(
      memberOfB.id,
    );
    const [after] = await databases.owner.select().from(users).where(eq(users.id, memberOfB.id));
    expect(after).toMatchObject({ fullName: before?.fullName, passwordHash: before?.passwordHash });
  });

  it("stores only a hash of the code, replaces a pending code for the same email, and audits neutrally", async () => {
    const email = `hash.${suffix()}@clinicachang.local`;
    const first = await invite(email);
    const second = await invite(email);

    const rows = await clinicA.scope.run((tx) =>
      tx.select().from(clinicInvitations).where(eq(clinicInvitations.email, email)),
    );
    expect(rows).toHaveLength(1);
    const stored = JSON.stringify(rows);
    for (const code of [first.invitation.code, second.invitation.code]) {
      expect(stored).not.toContain(code);
      expect(stored).not.toContain(code.replace("-", ""));
    }
    expect(rows[0]?.codeHash).toMatch(/^[0-9a-f]{64}$/);

    const audited = await clinicA.scope.run((tx) =>
      tx
        .select()
        .from(auditLogs)
        .where(eq(auditLogs.resourceId, rows[0]?.id ?? "")),
    );
    expect(audited.map((row) => row.action)).toEqual(["MEMBER_INVITED"]);
    expect(audited[0]?.metadata).toEqual({ roles: ["SECRETARY"], hasProfessionalProfile: false });
  });

  it("refuses a current member, and is ADMIN-only", async () => {
    const memberOfA = await clinicA.fixtures.user({ roles: ["SECRETARY"] });
    const [account] = await databases.owner
      .select({ email: users.email })
      .from(users)
      .where(eq(users.id, memberOfA));
    await expect(invite(account?.email ?? "")).rejects.toBeInstanceOf(AdminUserConflictError);

    const secretary = actorOf(memberOfA, "SECRETARY");
    await expect(
      inviteClinicMember(
        clinicA.scope,
        secretary,
        {
          identifier: `x.${suffix()}@clinicachang.local`,
          fullName: "Bloqueado",
          password: PASSWORD,
          roles: ["SECRETARY"],
        },
        clientMeta,
      ),
    ).rejects.toBeInstanceOf(AuthorizationError);
  });
});
