import { and, eq, inArray, isNull } from "drizzle-orm";
import { professionals, sessions, userRoles, users } from "@/db/schema";
import type { CouncilType } from "@/db/schema/enums";
import type { TenantScope, TenantTx } from "@/db/tenant-scope";
import { generateUuidV7 } from "@/db/uuid";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import { hashPassword } from "@/lib/auth/password";
import type { AuthActor, Role } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import {
  authorizeUserChange,
  belongsToOtherClinic,
  requireMember,
  resolveActorRole,
  translateWriteError,
} from "./admin-user-access";
import {
  assertReferencesInClinic,
  defaultCboCode,
  defaultCouncilType,
  findClinicProfessional,
  formatDefaultSignatureTitle,
  normalizeRqe,
  replaceProfessionalSpecialties,
  saveProfessionalProfile,
} from "./admin-user-professional";
import type { ClinicProfessional } from "./admin-user-professional";
import {
  adminUserIdSchema,
  AdminUserValidationError,
  updateAdminUserSchema,
} from "./admin-user-schemas";
import type { AdminUserSummary, UpdateAdminUserInput } from "./admin-user-schemas";

type ParsedUpdate = ReturnType<typeof updateAdminUserSchema.parse>;

function hasProfessionalEdits(parsed: ParsedUpdate): boolean {
  return (
    parsed.councilType !== undefined ||
    parsed.councilNumber !== undefined ||
    parsed.councilUf !== undefined ||
    parsed.rqe !== undefined ||
    parsed.signatureTitle !== undefined ||
    parsed.defaultRoomId !== undefined ||
    parsed.specialtyIds !== undefined
  );
}

function assertNotLockingSelfOut(actor: AuthActor, targetId: string, parsed: ParsedUpdate): void {
  if (targetId !== actor.userId) {
    return;
  }
  if (parsed.isActive === false) {
    throw new AdminUserValidationError(
      "CANNOT_DEACTIVATE_SELF",
      "Admin user cannot deactivate their own account",
      "Não é possível desativar o próprio usuário administrador.",
    );
  }
  if (parsed.roles !== undefined && !parsed.roles.includes("ADMIN")) {
    throw new AdminUserValidationError(
      "CANNOT_REMOVE_OWN_ADMIN_ROLE",
      "Admin user cannot remove their own ADMIN role",
      "Não é possível remover o próprio perfil de administrador.",
    );
  }
}

/** Replaces the user's roles in the clinic of `tx`, never in another clinic. */
async function replaceClinicRoles(
  tx: TenantTx,
  actor: AuthActor,
  userId: string,
  existingRoles: readonly Role[],
  nextRoles: readonly Role[],
): Promise<void> {
  const rolesToRemove = existingRoles.filter((role) => !nextRoles.includes(role));
  const rolesToAdd = nextRoles.filter((role) => !existingRoles.includes(role));
  if (rolesToRemove.length > 0) {
    await tx
      .delete(userRoles)
      .where(
        and(
          eq(userRoles.userId, userId),
          eq(userRoles.clinicId, tx.__tenant),
          inArray(userRoles.role, rolesToRemove),
        ),
      );
  }
  if (rolesToAdd.length > 0) {
    await tx
      .insert(userRoles)
      .values(
        rolesToAdd.map((role) => ({ id: generateUuidV7(), userId, role, grantedBy: actor.userId })),
      );
  }
}

async function updateExistingProfessional(
  tx: TenantTx,
  existing: ClinicProfessional,
  parsed: ParsedUpdate,
  fullName: string,
): Promise<void> {
  if (hasProfessionalEdits(parsed) || parsed.isActive !== undefined) {
    const councilType: CouncilType = parsed.councilType ?? existing.councilType;
    const councilNumber = parsed.councilNumber ?? existing.councilNumber;
    const councilUf = parsed.councilUf ?? existing.councilUf;
    const rqeNumber = parsed.rqe !== undefined ? normalizeRqe(parsed.rqe) : existing.rqeNumber;
    const signatureTitlePt =
      parsed.signatureTitle === undefined
        ? existing.signatureTitlePt
        : parsed.signatureTitle.length > 0
          ? parsed.signatureTitle
          : formatDefaultSignatureTitle(fullName, councilType, councilUf, councilNumber, rqeNumber);
    await tx
      .update(professionals)
      .set({
        councilType,
        councilNumber,
        councilUf,
        rqeNumber,
        defaultRoomId:
          parsed.defaultRoomId !== undefined ? parsed.defaultRoomId : existing.defaultRoomId,
        signatureTitlePt,
        isActive: parsed.isActive ?? existing.isActive,
        updatedAt: new Date(),
      })
      .where(eq(professionals.id, existing.id));
  }
  if (parsed.specialtyIds !== undefined) {
    await replaceProfessionalSpecialties(tx, existing.id, parsed.specialtyIds);
  }
}

async function createMissingProfessional(
  tx: TenantTx,
  userId: string,
  parsed: ParsedUpdate,
  roles: readonly Role[],
  fullName: string,
  isActive: boolean,
): Promise<void> {
  if (parsed.councilNumber === undefined || parsed.councilNumber.trim().length === 0) {
    throw new AdminUserValidationError(
      "COUNCIL_NUMBER_REQUIRED",
      "Council number is required to create a professional profile",
      "Informe o número do conselho profissional (CRM/CRP) para o perfil profissional.",
    );
  }
  const councilType = parsed.councilType ?? defaultCouncilType(roles);
  const councilNumber = parsed.councilNumber.trim();
  const councilUf = parsed.councilUf ?? "BA";
  const rqeNumber = normalizeRqe(parsed.rqe);
  await saveProfessionalProfile(tx, {
    userId,
    councilType,
    councilNumber,
    councilUf,
    rqeNumber,
    cboCode: defaultCboCode(councilType),
    defaultRoomId: parsed.defaultRoomId ?? null,
    signatureTitlePt:
      parsed.signatureTitle !== undefined && parsed.signatureTitle.length > 0
        ? parsed.signatureTitle
        : formatDefaultSignatureTitle(fullName, councilType, councilUf, councilNumber, rqeNumber),
    isActive,
    specialtyIds: parsed.specialtyIds ?? [],
  });
}

function auditMetadataOf(
  parsed: ParsedUpdate,
  roles: readonly Role[],
  previousIsActive: boolean,
  revokedSessionsCount: number,
): Record<string, unknown> | null {
  const fields = [
    "isActive",
    "fullName",
    "roles",
    "councilType",
    "councilNumber",
    "councilUf",
    "rqe",
    "signatureTitle",
    "defaultRoomId",
    "specialtyIds",
  ] as const;
  const updatedFields = fields.filter((field) => parsed[field] !== undefined);
  if (updatedFields.length === 0) {
    return null;
  }
  const metadata: Record<string, unknown> = { updatedFields, roles };
  if (parsed.isActive !== undefined) {
    metadata.previousIsActive = previousIsActive;
    metadata.isActive = parsed.isActive;
    metadata.revokedSessionsCount = revokedSessionsCount;
  }
  if (parsed.specialtyIds !== undefined) {
    metadata.specialtyCount = new Set(parsed.specialtyIds).size;
  }
  return metadata;
}

/**
 * Ends a shared account's membership in the clinic: its roles here go and its professional
 * profile here is deactivated. The account, its sessions and its other clinics are untouched;
 * the next request made in this clinic finds no membership. Re-adding it by email restores it.
 */
async function endSharedMembership(
  tx: TenantTx,
  actor: AuthActor,
  member: AdminUserSummary,
  clientMeta: RequestClientMetadata,
): Promise<AdminUserSummary> {
  await tx
    .delete(userRoles)
    .where(and(eq(userRoles.userId, member.id), eq(userRoles.clinicId, tx.__tenant)));
  if (member.professional !== null) {
    await tx
      .update(professionals)
      .set({ isActive: false, updatedAt: new Date() })
      .where(eq(professionals.id, member.professional.id));
  }
  await recordAuditEvent(tx, {
    actorId: actor.userId,
    actorRole: resolveActorRole(actor),
    action: "USER_UPDATED",
    resourceType: "users",
    resourceId: member.id,
    patientId: null,
    ipAddress: clientMeta.ipAddress,
    userAgent: clientMeta.userAgent,
    metadata: { updatedFields: ["isActive"], roles: [], isActive: false, membershipEnded: true },
  });
  return { ...member, isActive: false, roles: [] };
}

/**
 * Updates a member of the clinic: roles and professional profile in this clinic, and, only for
 * an account that belongs to no other clinic, its global data (name, password, platform block).
 * Deactivating a shared account ends its membership here and leaves it working elsewhere.
 * Password reset and platform block revoke the account's sessions. Prevents an admin from
 * deactivating themselves or dropping their own ADMIN role (422). Fail-closed audit in the same
 * transaction. Strictly `ADMIN`-only; a user who is not a member here is not found.
 */
export async function updateAdminUser(
  scope: TenantScope,
  actor: AuthActor,
  targetUserId: string,
  input: UpdateAdminUserInput,
  clientMeta: RequestClientMetadata,
): Promise<AdminUserSummary> {
  await authorizeUserChange(scope, actor, "update", clientMeta, "Denied user update");
  const validTargetId = adminUserIdSchema.parse(targetUserId);
  const parsed = updateAdminUserSchema.parse(input);
  assertNotLockingSelfOut(actor, validTargetId, parsed);
  const nextPasswordHash =
    parsed.newPassword !== undefined ? await hashPassword(parsed.newPassword) : undefined;

  try {
    return await scope.run(async (tx) => {
      const member = await requireMember(tx, validTargetId);
      const shared = await belongsToOtherClinic(tx, validTargetId);
      if (shared && (parsed.fullName !== undefined || nextPasswordHash !== undefined)) {
        throw new AdminUserValidationError(
          "SHARED_ACCOUNT",
          "The account also belongs to another clinic; its global data cannot be edited here",
          "Esta conta também pertence a outra clínica: a senha só pode ser alterada pelo próprio usuário, e o nome pelo suporte da plataforma.",
        );
      }
      if (shared && parsed.isActive === false) {
        return await endSharedMembership(tx, actor, member, clientMeta);
      }

      const now = new Date();
      const accountChanges = {
        ...(parsed.isActive !== undefined && !shared ? { isActive: parsed.isActive } : {}),
        ...(parsed.fullName !== undefined ? { fullName: parsed.fullName } : {}),
        // An administrator who knows the new password must not keep it valid for someone else.
        ...(nextPasswordHash !== undefined
          ? { passwordHash: nextPasswordHash, mustChangePassword: validTargetId !== actor.userId }
          : {}),
      };
      if (Object.keys(accountChanges).length > 0) {
        await tx
          .update(users)
          .set({ ...accountChanges, updatedAt: now })
          .where(eq(users.id, validTargetId));
      }

      const roles: Role[] =
        parsed.roles !== undefined ? Array.from(new Set(parsed.roles)) : [...member.roles];
      if (parsed.roles !== undefined) {
        await replaceClinicRoles(tx, actor, validTargetId, member.roles, roles);
      }

      await assertReferencesInClinic(tx, {
        defaultRoomId: parsed.defaultRoomId,
        specialtyIds: parsed.specialtyIds,
      });
      const fullName = parsed.fullName ?? member.fullName;
      const existingProfessional = await findClinicProfessional(tx, validTargetId);
      if (existingProfessional !== undefined) {
        await updateExistingProfessional(tx, existingProfessional, parsed, fullName);
      } else if (
        roles.includes("DOCTOR") ||
        roles.includes("PSYCHOLOGIST") ||
        hasProfessionalEdits(parsed)
      ) {
        await createMissingProfessional(
          tx,
          validTargetId,
          parsed,
          roles,
          fullName,
          parsed.isActive ?? member.isActive,
        );
      }

      let revokedSessionsCount = 0;
      if (!shared && (parsed.isActive === false || nextPasswordHash !== undefined)) {
        const revoked = await tx
          .update(sessions)
          .set({ revokedAt: now })
          .where(and(eq(sessions.userId, validTargetId), isNull(sessions.revokedAt)))
          .returning({ id: sessions.id });
        revokedSessionsCount = revoked.length;
      }

      const auditBase = {
        actorId: actor.userId,
        actorRole: resolveActorRole(actor),
        resourceType: "users",
        resourceId: validTargetId,
        patientId: null,
        ipAddress: clientMeta.ipAddress,
        userAgent: clientMeta.userAgent,
      } as const;
      const metadata = auditMetadataOf(parsed, roles, member.isActive, revokedSessionsCount);
      if (metadata !== null) {
        await recordAuditEvent(tx, { ...auditBase, action: "USER_UPDATED", metadata });
      }
      if (nextPasswordHash !== undefined) {
        await recordAuditEvent(tx, {
          ...auditBase,
          action: "USER_PASSWORD_RESET",
          metadata: { revokedSessionsCount },
        });
      }

      return requireMember(tx, validTargetId);
    });
  } catch (error: unknown) {
    throw translateWriteError(error, "Já existe um registro cadastrado com estes dados.");
  }
}
