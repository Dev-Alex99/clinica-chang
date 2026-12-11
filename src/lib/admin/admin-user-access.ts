import { and, asc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { extractPgErrorCode } from "@/db/pg-error";
import { professionalSpecialties, userRoles, users } from "@/db/schema";
import type { TenantScope, TenantTx } from "@/db/tenant-scope";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import { assertAuthorized, AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor, Role } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { findClinicProfessional } from "./admin-user-professional";
import {
  AdminUserConflictError,
  AdminUserNotFoundError,
  AdminUserValidationError,
} from "./admin-user-schemas";
import type { AdminUserProfessionalSummary, AdminUserSummary } from "./admin-user-schemas";

const COUNCIL_CONSTRAINT = "uq_professionals_clinic_council";

export function resolveActorRole(actor: AuthActor): string {
  return actor.activeRole ?? actor.roles[0] ?? "UNKNOWN";
}

function pgConstraintOf(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) {
    return undefined;
  }
  if ("constraint" in error && typeof error.constraint === "string") {
    return error.constraint;
  }
  return "cause" in error ? pgConstraintOf(error.cause) : undefined;
}

/** Maps the database's refusals of a create/update to the domain errors the API reports. */
export function translateWriteError(error: unknown, duplicateMessagePtBr: string): unknown {
  if (
    error instanceof AdminUserConflictError ||
    error instanceof AdminUserNotFoundError ||
    error instanceof AdminUserValidationError
  ) {
    return error;
  }
  const code = extractPgErrorCode(error);
  if (code === "23505") {
    return pgConstraintOf(error) === COUNCIL_CONSTRAINT
      ? new AdminUserConflictError(
          "COUNCIL_ALREADY_EXISTS",
          "Professional council registration already exists in the clinic",
          "Já existe um profissional cadastrado com este número de conselho (CRM/CRP).",
        )
      : new AdminUserConflictError(
          "USER_ALREADY_EXISTS",
          "Duplicate user data",
          duplicateMessagePtBr,
        );
  }
  if (code === "23503") {
    return new AdminUserValidationError(
      "INVALID_REFERENCE",
      "Referenced room or specialty does not exist",
      "Sala padrão ou especialidade informada não existe.",
    );
  }
  return error;
}

/**
 * Authorizes a change to the clinic's team. A refusal is audited as `ACCESS_DENIED` in its own
 * transaction of the clinic's scope, so the record survives the error that follows.
 */
export async function authorizeUserChange(
  scope: TenantScope,
  actor: AuthActor,
  action: "create" | "update" | "delete",
  clientMeta: RequestClientMetadata,
  reason: string,
): Promise<void> {
  try {
    assertAuthorized(actor, "clinic_config", action);
  } catch (error: unknown) {
    if (error instanceof AuthorizationError) {
      await scope.run((tx) =>
        recordAuditEvent(tx, {
          actorId: actor.userId,
          actorRole: resolveActorRole(actor),
          action: "ACCESS_DENIED",
          resourceType: "users",
          resourceId: null,
          patientId: null,
          ipAddress: clientMeta.ipAddress,
          userAgent: clientMeta.userAgent,
          metadata: { reason },
        }),
      );
    }
    throw error;
  }
}

export const adminUserColumns = {
  id: users.id,
  email: users.email,
  fullName: users.fullName,
  isActive: users.isActive,
  lastLoginAt: users.lastLoginAt,
  mfaEnabled: users.mfaEnabled,
};

/** Roles of a user in the clinic of `tx`. User ids span clinics, so the clinic is explicit. */
export async function clinicRolesOf(tx: TenantTx, userId: string): Promise<Role[]> {
  const rows = await tx
    .select({ role: userRoles.role })
    .from(userRoles)
    .where(and(eq(userRoles.userId, userId), eq(userRoles.clinicId, tx.__tenant)))
    .orderBy(asc(userRoles.role));
  return rows.map((row) => row.role);
}

const sharedAccountRowSchema = z.object({ shared: z.boolean() });

/** Whether the account also belongs to another clinic, whose memberships RLS hides here. */
export async function belongsToOtherClinic(tx: TenantTx, userId: string): Promise<boolean> {
  const result = await tx.execute(
    sql`SELECT user_belongs_to_other_clinic(${userId}::uuid) AS shared`,
  );
  return sharedAccountRowSchema.parse(result.rows[0]).shared;
}

/** The clinic's view of one member, or `null` when the user holds no role in the clinic. */
export async function loadMember(tx: TenantTx, userId: string): Promise<AdminUserSummary | null> {
  const roles = await clinicRolesOf(tx, userId);
  if (roles.length === 0) {
    return null;
  }
  const [userRow] = await tx
    .select(adminUserColumns)
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (userRow === undefined) {
    return null;
  }
  const prof = await findClinicProfessional(tx, userId);
  let professional: AdminUserProfessionalSummary | null = null;
  if (prof !== undefined) {
    const specRows = await tx
      .select({ specialtyId: professionalSpecialties.specialtyId })
      .from(professionalSpecialties)
      .where(eq(professionalSpecialties.professionalId, prof.id));
    professional = {
      id: prof.id,
      councilType: prof.councilType,
      councilNumber: prof.councilNumber,
      councilUf: prof.councilUf,
      rqe: prof.rqeNumber,
      signatureTitle: prof.signatureTitlePt,
      defaultRoomId: prof.defaultRoomId,
      specialtyIds: specRows.map((row) => row.specialtyId),
    };
  }
  return { ...userRow, roles, professional };
}

/** Like {@link loadMember}; a user who is not a member of the clinic is not found. */
export async function requireMember(tx: TenantTx, userId: string): Promise<AdminUserSummary> {
  const member = await loadMember(tx, userId);
  if (member === null) {
    throw new AdminUserNotFoundError(userId);
  }
  return member;
}
