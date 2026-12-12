import { randomBytes } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ZodError } from "zod";
import { auditLogs, sessions, userRoles, users } from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import { resolveClinicActorProfile } from "@/lib/auth/clinic-membership";
import { verifyPassword } from "@/lib/auth/password";
import { AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor, Role } from "@/lib/auth/roles";
import { createSession } from "@/lib/auth/session";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { inviteClinicMember } from "@/lib/invitations/invitation-service";
import { addMemberByInvitation } from "@/test/member-invitations";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { TestClinic, TestDatabases } from "@/test/test-clinic";
import {
  AdminUserConflictError,
  AdminUserInUseError,
  AdminUserNotFoundError,
  AdminUserValidationError,
  deleteAdminUser,
  getAdminUser,
  listAdminUsers,
  updateAdminUser,
} from "./users-service";
import type { CreateAdminUserInput } from "./users-service";

const clientMeta: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-admin-users-service",
};
const PASSWORD = "SenhaInicial!2026";
/** The password a shared account's holder chose when it joined its second clinic. */
const SHARED_PASSWORD = "SenhaDaTitular!2026";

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

function hasCode(code: string) {
  return (error: unknown) =>
    (error instanceof AdminUserValidationError || error instanceof AdminUserConflictError) &&
    error.code === code;
}

describe("clinic team: users are memberships of the active clinic (clinica_chang_app)", () => {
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

  function secretaryOf(clinic: TestClinic, admin: AuthActor) {
    return addMemberByInvitation(databases, clinic, admin, {
      identifier: `rec.${suffix()}@clinicachang.local`,
      fullName: "Secretária de Teste",
      password: PASSWORD,
      roles: ["SECRETARY"],
    });
  }

  /** An account that works in both clinics: SECRETARY in A, DOCTOR in B. */
  async function sharedMember() {
    const inB = await addMemberByInvitation(databases, clinicB, adminB, {
      identifier: `compartilhada.${suffix()}@clinicachang.local`,
      fullName: "Dra. Compartilhada",
      password: PASSWORD,
      roles: ["DOCTOR"],
      councilNumber: `S${suffix()}`,
    });
    const inA = await addMemberByInvitation(
      databases,
      clinicA,
      adminA,
      {
        identifier: inB.email,
        fullName: "Outro Nome",
        password: "OutraSenha!2026",
        roles: ["SECRETARY"],
      },
      { currentPassword: PASSWORD, newPassword: SHARED_PASSWORD },
    );
    return { userId: inB.id, email: inB.email, linked: inA };
  }

  it("keeps doctors and the reception out of user management", async () => {
    const doctor = actorOf(await clinicA.fixtures.user({ roles: ["DOCTOR"] }), "DOCTOR");
    const secretary = actorOf(await clinicA.fixtures.user({ roles: ["SECRETARY"] }), "SECRETARY");

    for (const actor of [doctor, secretary]) {
      await expect(listAdminUsers(clinicA.scope, actor)).rejects.toBeInstanceOf(AuthorizationError);
      await expect(
        inviteClinicMember(
          clinicA.scope,
          actor,
          {
            identifier: `x.${suffix()}@clinicachang.local`,
            fullName: "Bloqueado",
            password: PASSWORD,
            roles: ["SECRETARY"],
          },
          clientMeta,
        ),
      ).rejects.toBeInstanceOf(AuthorizationError);
    }
  });

  it("refuses a bare user name: a new member is invited by full e-mail", async () => {
    await expect(
      inviteClinicMember(
        clinicA.scope,
        adminA,
        {
          identifier: `rec.${suffix()}`,
          fullName: "Sem Domínio",
          password: PASSWORD,
          roles: ["SECRETARY"],
        },
        clientMeta,
      ),
    ).rejects.toBeInstanceOf(ZodError);
  });

  it("adds a new account with a temporary password once it accepts, with an audit trail in the clinic", async () => {
    const identifier = `rec.${suffix()}@clinicachang.local`;
    const user = await addMemberByInvitation(databases, clinicA, adminA, {
      identifier,
      fullName: "Recepção Nova",
      password: PASSWORD,
      roles: ["SECRETARY"],
    });

    expect(user).toMatchObject({
      email: identifier,
      fullName: "Recepção Nova",
      roles: ["SECRETARY"],
      isActive: true,
    });
    const [account] = await databases.owner.select().from(users).where(eq(users.id, user.id));
    expect(account?.mustChangePassword).toBe(true);
    const audited = await clinicA.scope.run((tx) =>
      tx
        .select({ action: auditLogs.action })
        .from(auditLogs)
        .where(and(eq(auditLogs.actorId, user.id), eq(auditLogs.action, "INVITATION_ACCEPTED"))),
    );
    expect(audited).toHaveLength(1);
  });

  it("creates a doctor with the clinic's room and specialties, and a council unique within the clinic only", async () => {
    const roomId = await clinicA.fixtures.room();
    const specialtyId = await clinicA.fixtures.specialty();
    const councilNumber = `C${suffix()}`;
    const doctor = {
      fullName: "Dr. Conselho",
      password: PASSWORD,
      roles: ["DOCTOR"],
      councilType: "CRM",
      councilNumber,
      councilUf: "BA",
    } satisfies Omit<CreateAdminUserInput, "identifier">;

    const user = await addMemberByInvitation(databases, clinicA, adminA, {
      ...doctor,
      identifier: `doc.${suffix()}@clinicachang.local`,
      rqe: "4321",
      defaultRoomId: roomId,
      specialtyIds: [specialtyId],
    });
    expect(user.professional).toMatchObject({
      councilNumber,
      rqe: "4321",
      defaultRoomId: roomId,
      specialtyIds: [specialtyId],
      signatureTitle: `Dr. Conselho — CRM-BA ${councilNumber} | RQE 4321`,
    });

    await expect(
      inviteClinicMember(
        clinicA.scope,
        adminA,
        { ...doctor, identifier: `doc.${suffix()}@clinicachang.local` },
        clientMeta,
      ),
    ).rejects.toSatisfy(hasCode("COUNCIL_ALREADY_EXISTS"));
    const inB = await addMemberByInvitation(databases, clinicB, adminB, {
      ...doctor,
      identifier: `doc.${suffix()}@clinicachang.local`,
    });
    expect(inB.professional?.councilNumber).toBe(councilNumber);
  });

  it("refuses a room or specialty of another clinic for a professional profile", async () => {
    const roomOfB = await clinicB.fixtures.room();
    const specialtyOfB = await clinicB.fixtures.specialty();
    const base = {
      fullName: "Dr. Referência",
      password: PASSWORD,
      roles: ["DOCTOR"],
      councilNumber: `R${suffix()}`,
    } satisfies Omit<CreateAdminUserInput, "identifier">;

    await expect(
      inviteClinicMember(
        clinicA.scope,
        adminA,
        { ...base, identifier: `r.${suffix()}@clinicachang.local`, defaultRoomId: roomOfB },
        clientMeta,
      ),
    ).rejects.toSatisfy(hasCode("INVALID_REFERENCE"));
    await expect(
      inviteClinicMember(
        clinicA.scope,
        adminA,
        { ...base, identifier: `r.${suffix()}@clinicachang.local`, specialtyIds: [specialtyOfB] },
        clientMeta,
      ),
    ).rejects.toSatisfy(hasCode("INVALID_REFERENCE"));
  });

  it("adds an existing account by email with its own name, and the password its holder chose on accepting", async () => {
    const { userId, linked } = await sharedMember();

    expect(linked).toMatchObject({
      id: userId,
      fullName: "Dra. Compartilhada",
      roles: ["SECRETARY"],
    });
    const [account] = await databases.owner.select().from(users).where(eq(users.id, userId));
    expect(account?.fullName).toBe("Dra. Compartilhada");
    expect(await verifyPassword(SHARED_PASSWORD, account?.passwordHash ?? "")).toBe(true);
    expect((await getAdminUser(clinicB.scope, adminB, userId)).roles).toEqual(["DOCTOR"]);

    await expect(
      inviteClinicMember(
        clinicA.scope,
        adminA,
        { identifier: linked.email, fullName: "De Novo", password: PASSWORD, roles: ["ADMIN"] },
        clientMeta,
      ),
    ).rejects.toSatisfy(hasCode("USER_ALREADY_EXISTS"));
  });

  it("lists and opens only the clinic's members; a member of another clinic is not found", async () => {
    const onlyInB = await secretaryOf(clinicB, adminB);
    const inA = await secretaryOf(clinicA, adminA);

    const listedIds = (await listAdminUsers(clinicA.scope, adminA)).map((user) => user.id);
    expect(listedIds).toContain(inA.id);
    expect(listedIds).not.toContain(onlyInB.id);
    expect(listedIds).not.toContain(adminB.userId);

    await expect(getAdminUser(clinicA.scope, adminA, onlyInB.id)).rejects.toBeInstanceOf(
      AdminUserNotFoundError,
    );
    await expect(
      updateAdminUser(
        clinicA.scope,
        adminA,
        onlyInB.id,
        { fullName: "Invadido", roles: ["ADMIN"] },
        clientMeta,
      ),
    ).rejects.toBeInstanceOf(AdminUserNotFoundError);
    await expect(
      deleteAdminUser(clinicA.scope, adminA, onlyInB.id, clientMeta),
    ).rejects.toBeInstanceOf(AdminUserNotFoundError);

    const [account] = await databases.owner.select().from(users).where(eq(users.id, onlyInB.id));
    expect(account?.fullName).toBe("Secretária de Teste");
    expect((await getAdminUser(clinicB.scope, adminB, onlyInB.id)).roles).toEqual(["SECRETARY"]);
  });

  it("edits the roles in the active clinic without touching those of another clinic", async () => {
    const { userId } = await sharedMember();

    const updated = await updateAdminUser(
      clinicA.scope,
      adminA,
      userId,
      { roles: ["ADMIN"] },
      clientMeta,
    );

    expect(updated.roles).toEqual(["ADMIN"]);
    expect((await getAdminUser(clinicB.scope, adminB, userId)).roles).toEqual(["DOCTOR"]);
    const rolesEverywhere = await databases.owner
      .select({ clinicId: userRoles.clinicId, role: userRoles.role })
      .from(userRoles)
      .where(eq(userRoles.userId, userId));
    expect(rolesEverywhere).toHaveLength(2);
  });

  it("deactivating a member in one clinic leaves the account working in the other", async () => {
    const { userId } = await sharedMember();
    const session = await createSession(
      userId,
      "127.0.0.1",
      "vitest",
      databases.app,
      clinicB.clinicId,
    );

    const deactivated = await updateAdminUser(
      clinicA.scope,
      adminA,
      userId,
      { isActive: false },
      clientMeta,
    );

    expect(deactivated).toMatchObject({ id: userId, isActive: false, roles: [] });
    expect(await resolveClinicActorProfile(databases.app, userId, clinicA.clinicId)).toBeNull();
    expect(
      (await resolveClinicActorProfile(databases.app, userId, clinicB.clinicId))?.roles,
    ).toEqual(["DOCTOR"]);
    const [account] = await databases.owner.select().from(users).where(eq(users.id, userId));
    expect(account?.isActive).toBe(true);
    const [sessionRow] = await databases.owner
      .select()
      .from(sessions)
      .where(eq(sessions.id, session.sessionId));
    expect(sessionRow?.revokedAt).toBeNull();
    expect((await listAdminUsers(clinicA.scope, adminA)).map((user) => user.id)).not.toContain(
      userId,
    );
  });

  it("does not let one clinic edit the name or password of an account another clinic shares", async () => {
    const { userId } = await sharedMember();

    await expect(
      updateAdminUser(clinicA.scope, adminA, userId, { fullName: "Renomeada" }, clientMeta),
    ).rejects.toSatisfy(hasCode("SHARED_ACCOUNT"));
    await expect(
      updateAdminUser(
        clinicA.scope,
        adminA,
        userId,
        { newPassword: "NovaSenha!20261" },
        clientMeta,
      ),
    ).rejects.toSatisfy(hasCode("SHARED_ACCOUNT"));
  });

  it("resets the password of an account of its own, revoking its sessions", async () => {
    const target = await secretaryOf(clinicA, adminA);
    const session = await createSession(
      target.id,
      "127.0.0.1",
      "vitest",
      databases.app,
      clinicA.clinicId,
    );

    await updateAdminUser(
      clinicA.scope,
      adminA,
      target.id,
      { newPassword: "NovaSenha!20261" },
      clientMeta,
    );

    const [account] = await databases.owner.select().from(users).where(eq(users.id, target.id));
    expect(await verifyPassword("NovaSenha!20261", account?.passwordHash ?? "")).toBe(true);
    const [sessionRow] = await databases.owner
      .select()
      .from(sessions)
      .where(eq(sessions.id, session.sessionId));
    expect(sessionRow?.revokedAt).not.toBeNull();
    const audited = await clinicA.scope.run((tx) =>
      tx
        .select({ id: auditLogs.id })
        .from(auditLogs)
        .where(
          and(eq(auditLogs.resourceId, target.id), eq(auditLogs.action, "USER_PASSWORD_RESET")),
        ),
    );
    expect(audited).toHaveLength(1);
  });

  it("blocks and unblocks an account of its own, revoking its sessions", async () => {
    const target = await secretaryOf(clinicA, adminA);
    const session = await createSession(
      target.id,
      "127.0.0.1",
      "vitest",
      databases.app,
      clinicA.clinicId,
    );

    const deactivated = await updateAdminUser(
      clinicA.scope,
      adminA,
      target.id,
      { isActive: false },
      clientMeta,
    );
    expect(deactivated).toMatchObject({ isActive: false, roles: ["SECRETARY"] });
    const [sessionRow] = await databases.owner
      .select()
      .from(sessions)
      .where(eq(sessions.id, session.sessionId));
    expect(sessionRow?.revokedAt).not.toBeNull();

    expect(
      (await updateAdminUser(clinicA.scope, adminA, target.id, { isActive: true }, clientMeta))
        .isActive,
    ).toBe(true);
  });

  it("protects the admin from locking themselves out", async () => {
    await expect(
      updateAdminUser(clinicA.scope, adminA, adminA.userId, { isActive: false }, clientMeta),
    ).rejects.toSatisfy(hasCode("CANNOT_DEACTIVATE_SELF"));
    await expect(
      updateAdminUser(clinicA.scope, adminA, adminA.userId, { roles: ["SECRETARY"] }, clientMeta),
    ).rejects.toSatisfy(hasCode("CANNOT_REMOVE_OWN_ADMIN_ROLE"));
    await expect(
      deleteAdminUser(clinicA.scope, adminA, adminA.userId, clientMeta),
    ).rejects.toSatisfy(hasCode("CANNOT_DELETE_SELF"));
  });

  it("edits a doctor's registration and creates the profile when a member becomes a doctor", async () => {
    const roomId = await clinicA.fixtures.room();
    const specialtyId = await clinicA.fixtures.specialty();
    const target = await secretaryOf(clinicA, adminA);

    await expect(
      updateAdminUser(clinicA.scope, adminA, target.id, { roles: ["DOCTOR"] }, clientMeta),
    ).rejects.toSatisfy(hasCode("COUNCIL_NUMBER_REQUIRED"));

    const councilNumber = `P${suffix()}`;
    const promoted = await updateAdminUser(
      clinicA.scope,
      adminA,
      target.id,
      { roles: ["DOCTOR"], councilNumber, councilUf: "sp", specialtyIds: [specialtyId] },
      clientMeta,
    );
    expect(promoted.professional).toMatchObject({
      councilNumber,
      councilUf: "SP",
      specialtyIds: [specialtyId],
    });

    const edited = await updateAdminUser(
      clinicA.scope,
      adminA,
      target.id,
      { rqe: "99887", defaultRoomId: roomId, signatureTitle: "Dra. Promovida — CRM-SP" },
      clientMeta,
    );
    expect(edited.professional).toMatchObject({
      rqe: "99887",
      defaultRoomId: roomId,
      signatureTitle: "Dra. Promovida — CRM-SP",
    });

    const roomOfB = await clinicB.fixtures.room();
    await expect(
      updateAdminUser(clinicA.scope, adminA, target.id, { defaultRoomId: roomOfB }, clientMeta),
    ).rejects.toSatisfy(hasCode("INVALID_REFERENCE"));
  });

  it("deletes an unused account, keeps one with history, and only removes a shared one from the clinic", async () => {
    // Accepting an invitation is itself history (the holder signed in), so an unused member is a
    // fixture account that never did anything.
    const unused = await clinicA.fixtures.user({ roles: ["SECRETARY"] });
    expect((await deleteAdminUser(clinicA.scope, adminA, unused, clientMeta)).id).toBe(unused);
    expect(await databases.owner.select().from(users).where(eq(users.id, unused))).toHaveLength(0);

    const withHistory = await secretaryOf(clinicA, adminA);
    await clinicA.scope.run((tx) =>
      recordAuditEvent(tx, {
        actorId: withHistory.id,
        actorRole: "SECRETARY",
        action: "PATIENTS_LISTED",
        resourceType: "patient",
        resourceId: generateUuidV7(),
      }),
    );
    await expect(
      deleteAdminUser(clinicA.scope, adminA, withHistory.id, clientMeta),
    ).rejects.toBeInstanceOf(AdminUserInUseError);

    const { userId } = await sharedMember();
    expect((await deleteAdminUser(clinicA.scope, adminA, userId, clientMeta)).id).toBe(userId);
    await expect(getAdminUser(clinicA.scope, adminA, userId)).rejects.toBeInstanceOf(
      AdminUserNotFoundError,
    );
    expect((await getAdminUser(clinicB.scope, adminB, userId)).roles).toEqual(["DOCTOR"]);
  });
});
