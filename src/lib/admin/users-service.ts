import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { extractPgErrorCode } from "@/db/pg-error";
import {
  professionals,
  professionalSchedules,
  professionalSpecialties,
  sessions,
  userRoles,
  users,
} from "@/db/schema";
import type { TenantScope } from "@/db/tenant-scope";
import { generateUuidV7 } from "@/db/uuid";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import { hashPassword } from "@/lib/auth/password";
import { assertAuthorized } from "@/lib/auth/rbac";
import type { AuthActor, Role } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import {
  adminUserColumns,
  authorizeUserChange,
  belongsToOtherClinic,
  clinicRolesOf,
  requireMember,
  resolveActorRole,
  translateWriteError,
} from "./admin-user-access";
import {
  assertReferencesInClinic,
  defaultCboCode,
  defaultCouncilType,
  formatDefaultSignatureTitle,
  normalizeRqe,
  saveProfessionalProfile,
} from "./admin-user-professional";
import {
  AdminUserConflictError,
  AdminUserInUseError,
  AdminUserNotFoundError,
  adminUserIdSchema,
  AdminUserValidationError,
  createAdminUserSchema,
  DEFAULT_USER_EMAIL_DOMAIN,
} from "./admin-user-schemas";
import type {
  AdminUserProfessionalSummary,
  AdminUserSummary,
  CreateAdminUserInput,
  CreatedAdminUser,
} from "./admin-user-schemas";

export * from "./admin-user-schemas";
export { updateAdminUser } from "./users-update-service";

function normalizeIdentifierToEmail(identifier: string): string {
  const normalized = identifier.trim().toLowerCase();
  return normalized.includes("@") ? normalized : `${normalized}@${DEFAULT_USER_EMAIL_DOMAIN}`;
}

function assertCanReadUsers(actor: AuthActor): void {
  // Strictly ADMIN-only: `audit_logs:read` (without targetUserId) + `clinic_config:read`
  assertAuthorized(actor, "audit_logs", "read");
  assertAuthorized(actor, "clinic_config", "read");
}

/**
 * Lists the members of the clinic (users holding at least one role there) with their roles and
 * professional profile in this clinic. Strictly `ADMIN`-only. Never exposes password or MFA data.
 */
export async function listAdminUsers(scope: TenantScope, actor: AuthActor): Promise<readonly AdminUserSummary[]> {
  assertCanReadUsers(actor);

  return scope.run(async (tx) => {
    const roleRows = await tx
      .select({ userId: userRoles.userId, role: userRoles.role })
      .from(userRoles)
      .where(eq(userRoles.clinicId, scope.clinicId))
      .orderBy(asc(userRoles.role));
    const memberIds = Array.from(new Set(roleRows.map((row) => row.userId)));
    if (memberIds.length === 0) {
      return [];
    }

    const userRows = await tx
      .select(adminUserColumns)
      .from(users)
      .where(inArray(users.id, memberIds))
      .orderBy(asc(users.fullName), asc(users.email));
    const professionalRows = await tx
      .select({
        id: professionals.id,
        userId: professionals.userId,
        councilType: professionals.councilType,
        councilNumber: professionals.councilNumber,
        councilUf: professionals.councilUf,
        rqeNumber: professionals.rqeNumber,
        signatureTitlePt: professionals.signatureTitlePt,
        defaultRoomId: professionals.defaultRoomId,
      })
      .from(professionals)
      .where(and(eq(professionals.clinicId, scope.clinicId), inArray(professionals.userId, memberIds)));
    const profIds = professionalRows.map((row) => row.id);
    const profSpecRows =
      profIds.length === 0
        ? []
        : await tx
            .select({
              professionalId: professionalSpecialties.professionalId,
              specialtyId: professionalSpecialties.specialtyId,
            })
            .from(professionalSpecialties)
            .where(inArray(professionalSpecialties.professionalId, profIds));

    const rolesByUserId = new Map<string, Role[]>();
    for (const row of roleRows) {
      rolesByUserId.set(row.userId, [...(rolesByUserId.get(row.userId) ?? []), row.role]);
    }
    const specialtiesByProfId = new Map<string, string[]>();
    for (const row of profSpecRows) {
      specialtiesByProfId.set(row.professionalId, [...(specialtiesByProfId.get(row.professionalId) ?? []), row.specialtyId]);
    }
    const professionalByUserId = new Map<string, AdminUserProfessionalSummary>();
    for (const prof of professionalRows) {
      professionalByUserId.set(prof.userId, {
        id: prof.id,
        councilType: prof.councilType,
        councilNumber: prof.councilNumber,
        councilUf: prof.councilUf,
        rqe: prof.rqeNumber,
        signatureTitle: prof.signatureTitlePt,
        defaultRoomId: prof.defaultRoomId,
        specialtyIds: specialtiesByProfId.get(prof.id) ?? [],
      });
    }

    return userRows.map((userRow) => ({
      ...userRow,
      roles: rolesByUserId.get(userRow.id) ?? [],
      professional: professionalByUserId.get(userRow.id) ?? null,
    }));
  });
}

/** One member of the clinic. A user who is not a member here is not found. `ADMIN`-only. */
export async function getAdminUser(scope: TenantScope, actor: AuthActor, targetUserId: string): Promise<AdminUserSummary> {
  assertCanReadUsers(actor);
  const parsedId = adminUserIdSchema.safeParse(targetUserId);
  if (!parsedId.success) {
    throw new AdminUserNotFoundError(targetUserId);
  }
  return scope.run((tx) => requireMember(tx, parsedId.data));
}

/** Whether the user holds a role in the clinic: the gate of identity operations on a member. */
export async function isClinicMember(scope: TenantScope, userId: string): Promise<boolean> {
  return scope.run(async (tx) => (await clinicRolesOf(tx, userId)).length > 0);
}

/**
 * Adds a member to the clinic by email (or username at the default domain). A new email gets a
 * new account with a temporary password; an existing account is linked as it is, its name and
 * password untouched (spec 02, D2). Assigns the roles in this clinic and, for `DOCTOR` or
 * `PSYCHOLOGIST`, a professional profile of this clinic. Fail-closed `USER_CREATED` audit in the
 * same transaction. Strictly `ADMIN`-only.
 */
export async function createAdminUser(
  scope: TenantScope,
  actor: AuthActor,
  input: CreateAdminUserInput,
  clientMeta: RequestClientMetadata,
): Promise<CreatedAdminUser> {
  await authorizeUserChange(scope, actor, "create", clientMeta, "Denied user creation");

  const parsed = createAdminUserSchema.parse(input);
  const email = normalizeIdentifierToEmail(parsed.identifier);
  const uniqueRoles: Role[] = Array.from(new Set(parsed.roles));
  const passwordHash = await hashPassword(parsed.password);
  const needsProfessional = uniqueRoles.includes("DOCTOR") || uniqueRoles.includes("PSYCHOLOGIST");
  const specialtyIds = Array.from(new Set(parsed.specialtyIds ?? []));

  try {
    return await scope.run(async (tx) => {
      const [existingAccount] = await tx
        .select({ id: users.id, fullName: users.fullName })
        .from(users)
        .where(sql`lower(${users.email}) = ${email}`)
        .limit(1);

      if (existingAccount !== undefined && (await clinicRolesOf(tx, existingAccount.id)).length > 0) {
        throw new AdminUserConflictError(
          "USER_ALREADY_EXISTS",
          "User is already a member of the clinic",
          "Este usuário já é membro desta clínica.",
        );
      }

      const userId = existingAccount?.id ?? generateUuidV7();
      const fullName = existingAccount?.fullName ?? parsed.fullName;
      if (existingAccount === undefined) {
        await tx.insert(users).values({
          id: userId,
          email,
          passwordHash,
          mustChangePassword: true,
          fullName,
          isActive: true,
        });
      }

      await tx
        .insert(userRoles)
        .values(uniqueRoles.map((role) => ({ id: generateUuidV7(), userId, role, grantedBy: actor.userId })));

      if (needsProfessional) {
        await assertReferencesInClinic(tx, { defaultRoomId: parsed.defaultRoomId, specialtyIds });
        const councilType = parsed.councilType ?? defaultCouncilType(uniqueRoles);
        const councilNumber = (parsed.councilNumber ?? "").trim();
        const councilUf = parsed.councilUf ?? "BA";
        const rqeNumber = normalizeRqe(parsed.rqe);
        const signatureTitle = parsed.signatureTitle?.trim() ?? "";
        await saveProfessionalProfile(tx, {
          userId,
          councilType,
          councilNumber,
          councilUf,
          rqeNumber,
          cboCode: parsed.cboCode?.trim() || defaultCboCode(councilType),
          defaultRoomId: parsed.defaultRoomId ?? null,
          signatureTitlePt:
            signatureTitle.length > 0
              ? signatureTitle
              : formatDefaultSignatureTitle(fullName, councilType, councilUf, councilNumber, rqeNumber),
          isActive: true,
          specialtyIds,
        });
      }

      await recordAuditEvent(tx, {
        actorId: actor.userId,
        actorRole: resolveActorRole(actor),
        action: "USER_CREATED",
        resourceType: "users",
        resourceId: userId,
        patientId: null,
        ipAddress: clientMeta.ipAddress,
        userAgent: clientMeta.userAgent,
        metadata: {
          roles: uniqueRoles,
          hasProfessionalProfile: needsProfessional,
          specialtyCount: needsProfessional ? specialtyIds.length : 0,
          linkedExistingAccount: existingAccount !== undefined,
        },
      });

      return { user: await requireMember(tx, userId), linkedExistingAccount: existingAccount !== undefined };
    });
  } catch (error: unknown) {
    throw translateWriteError(error, "Já existe um usuário cadastrado com este identificador ou e-mail.");
  }
}


export interface DeletedAdminUser {
  readonly id: string;
  readonly email: string;
}

/**
 * Removes a member from the clinic: its roles and its professional profile here (with its
 * specialties and working hours). An account that belongs to no other clinic is deleted with
 * its sessions; one shared with another clinic keeps working there. Blocks self-deletion (422);
 * any history that references the account or profile (23503) becomes `AdminUserInUseError`
 * (409), so nothing is deleted. Fail-closed `USER_DELETED` audit. Strictly `ADMIN`-only.
 */
export async function deleteAdminUser(
  scope: TenantScope,
  actor: AuthActor,
  targetUserId: string,
  clientMeta: RequestClientMetadata,
): Promise<DeletedAdminUser> {
  await authorizeUserChange(scope, actor, "delete", clientMeta, "Denied user deletion");
  const validTargetId = adminUserIdSchema.parse(targetUserId);
  if (validTargetId === actor.userId) {
    throw new AdminUserValidationError(
      "CANNOT_DELETE_SELF",
      "Admin user cannot delete their own account",
      "Não é possível excluir o próprio usuário administrador.",
    );
  }

  try {
    return await scope.run(async (tx) => {
      const member = await requireMember(tx, validTargetId);
      const shared = await belongsToOtherClinic(tx, validTargetId);

      if (member.professional !== null) {
        const professionalId = member.professional.id;
        await tx.delete(professionalSpecialties).where(eq(professionalSpecialties.professionalId, professionalId));
        await tx.delete(professionalSchedules).where(eq(professionalSchedules.professionalId, professionalId));
        await tx.delete(professionals).where(eq(professionals.id, professionalId));
      }
      await tx
        .delete(userRoles)
        .where(and(eq(userRoles.userId, validTargetId), eq(userRoles.clinicId, scope.clinicId)));
      if (!shared) {
        await tx.delete(sessions).where(eq(sessions.userId, validTargetId));
        await tx.delete(users).where(eq(users.id, validTargetId));
      }

      await recordAuditEvent(tx, {
        actorId: actor.userId,
        actorRole: resolveActorRole(actor),
        action: "USER_DELETED",
        resourceType: "users",
        resourceId: validTargetId,
        patientId: null,
        ipAddress: clientMeta.ipAddress,
        userAgent: clientMeta.userAgent,
        metadata: { hadProfessionalProfile: member.professional !== null, membershipOnly: shared },
      });

      return { id: member.id, email: member.email };
    });
  } catch (error: unknown) {
    if (extractPgErrorCode(error) === "23503") {
      throw new AdminUserInUseError(validTargetId);
    }
    throw error;
  }
}
