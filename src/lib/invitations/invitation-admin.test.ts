import { randomBytes } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auditLogs, userTermsAcceptances, users } from "@/db/schema";
import { AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor, Role } from "@/lib/auth/roles";
import { createSession } from "@/lib/auth/session";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { CURRENT_PLATFORM_TERMS_VERSION } from "@/lib/privacy/platform-terms-content";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { TestClinic, TestDatabases } from "@/test/test-clinic";
import { acceptClinicInvitation } from "./invitation-acceptance";
import {
  InvitationNotFoundError,
  listPendingInvitations,
  revokeInvitation,
} from "./invitation-admin";
import { inviteClinicMember } from "./invitation-service";

const clientMeta: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-invitation-admin",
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

describe("pending invitations: list and revoke (clinica_chang_app)", () => {
  let databases: TestDatabases;
  let clinicA: TestClinic;
  let clinicB: TestClinic;
  let adminA: AuthActor;
  let adminB: AuthActor;

  beforeAll(async () => {
    databases = openTestDatabases();
    clinicA = await createTestClinic(databases);
    clinicB = await createTestClinic(databases);
    adminA = actorOf(await clinicA.fixtures.user({ roles: ["ADMIN"] }), "ADMIN");
    adminB = actorOf(await clinicB.fixtures.user({ roles: ["ADMIN"] }), "ADMIN");
  });

  afterAll(async () => {
    await databases.end();
  });

  function invite(clinic: TestClinic, admin: AuthActor, identifier: string) {
    return inviteClinicMember(
      clinic.scope,
      admin,
      {
        identifier,
        fullName: "Nome Convidado",
        password: PASSWORD,
        roles: ["SECRETARY", "DOCTOR"],
        councilNumber: suffix(),
      },
      clientMeta,
    );
  }

  it("lists the clinic's pending invitations with the email masked, the roles and the expiry", async () => {
    const local = `mariana.${suffix()}`;
    const { invitation } = await invite(clinicA, adminA, `${local}@clinicachang.local`);

    const pending = await listPendingInvitations(clinicA.scope, adminA);
    const listed = pending.find(
      (item) => item.maskedEmail === `${local.slice(0, 2)}***@clinicachang.local`,
    );

    expect(listed).toMatchObject({
      roles: ["SECRETARY", "DOCTOR"],
      expiresAt: invitation.expiresAt,
    });
    expect(listed?.createdAt).toBeInstanceOf(Date);
    expect(JSON.stringify(pending)).not.toContain(local);
    expect(JSON.stringify(pending)).not.toContain(invitation.code);
  });

  it("does not list another clinic's invitations", async () => {
    const local = `outra.${suffix()}`;
    await invite(clinicB, adminB, `${local}@clinicachang.local`);

    const pendingA = await listPendingInvitations(clinicA.scope, adminA);
    expect(pendingA.map((item) => item.maskedEmail)).not.toContain(
      `${local.slice(0, 2)}***@clinicachang.local`,
    );
    const pendingB = await listPendingInvitations(clinicB.scope, adminB);
    expect(pendingB.map((item) => item.maskedEmail)).toContain(
      `${local.slice(0, 2)}***@clinicachang.local`,
    );
  });

  it("revokes an invitation, so its code no longer works, and audits it in the clinic", async () => {
    const email = `revogada.${suffix()}@clinicachang.local`;
    const { invitation } = await invite(clinicA, adminA, email);
    const listed = (await listPendingInvitations(clinicA.scope, adminA)).find(
      (item) =>
        item.maskedEmail === `re***@clinicachang.local` &&
        item.expiresAt.getTime() === invitation.expiresAt.getTime(),
    );
    const invitationId = listed?.id ?? "";

    await revokeInvitation(clinicA.scope, adminA, invitationId, clientMeta);

    expect(
      (await listPendingInvitations(clinicA.scope, adminA)).map((item) => item.id),
    ).not.toContain(invitationId);
    const audited = await clinicA.scope.run((tx) =>
      tx
        .select({ action: auditLogs.action, actorId: auditLogs.actorId })
        .from(auditLogs)
        .where(eq(auditLogs.resourceId, invitationId)),
    );
    expect(audited).toContainEqual({ action: "MEMBER_INVITATION_REVOKED", actorId: adminA.userId });

    const [account] = await databases.owner
      .select({ id: users.id })
      .from(users)
      .where(sql`lower(${users.email}) = ${email}`);
    await databases.owner
      .update(users)
      .set({ mustChangePassword: false })
      .where(eq(users.id, account?.id ?? ""));
    await databases.owner
      .insert(userTermsAcceptances)
      .values({ userId: account?.id ?? "", termsVersion: CURRENT_PLATFORM_TERMS_VERSION })
      .onConflictDoNothing({
        target: [userTermsAcceptances.userId, userTermsAcceptances.termsVersion],
      });
    const session = await createSession(account?.id ?? "", null, null, databases.app);
    const outcome = await acceptClinicInvitation(
      session.token,
      { code: invitation.code },
      clientMeta,
      {
        db: databases.app,
        limiter: () =>
          Promise.resolve({ allowed: true, count: 1, remaining: 1, retryAfterSeconds: 0 }),
        clock: () => new Date(),
      },
    );
    expect(outcome.kind).toBe("INVALID_CODE");
  });

  it("answers not found for another clinic's invitation and an unknown id alike, and changes nothing", async () => {
    await invite(clinicB, adminB, `alheia.${suffix()}@clinicachang.local`);
    const [foreign] = await listPendingInvitations(clinicB.scope, adminB);
    const foreignId = foreign?.id ?? "";

    await expect(
      revokeInvitation(clinicA.scope, adminA, foreignId, clientMeta),
    ).rejects.toBeInstanceOf(InvitationNotFoundError);
    await expect(
      revokeInvitation(clinicA.scope, adminA, "01900000-0000-7000-8000-000000000000", clientMeta),
    ).rejects.toMatchObject({ statusCode: 404, code: "INVITATION_NOT_FOUND" });
    expect((await listPendingInvitations(clinicB.scope, adminB)).map((item) => item.id)).toContain(
      foreignId,
    );
  });

  it("is ADMIN-only", async () => {
    const secretary = actorOf(await clinicA.fixtures.user({ roles: ["SECRETARY"] }), "SECRETARY");
    await expect(listPendingInvitations(clinicA.scope, secretary)).rejects.toBeInstanceOf(
      AuthorizationError,
    );
    const [any] = await listPendingInvitations(clinicA.scope, adminA);
    await expect(
      revokeInvitation(clinicA.scope, secretary, any?.id ?? "", clientMeta),
    ).rejects.toBeInstanceOf(AuthorizationError);
  });
});
