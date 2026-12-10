import type { TenantScope } from "@/db/tenant-scope";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import { AuthorizationError } from "@/lib/auth/rbac";
import { hasActiveCouncil, hasRole } from "@/lib/auth/roles";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";

/** Access rules shared by the staff-facing TCLE operations (list, issue, reissue, export). */

export function resolveActorRole(actor: AuthActor): string {
  return actor.activeRole ?? actor.roles[0] ?? "UNKNOWN";
}

export function isDoctorWithCrm(actor: AuthActor): boolean {
  return (
    actor.isActive !== false &&
    hasRole(actor, "DOCTOR") &&
    hasActiveCouncil(actor, "CRM") &&
    actor.professionalId !== null &&
    actor.professionalId.trim().length > 0
  );
}

export function isPsychologistWithCrp(actor: AuthActor): boolean {
  return (
    actor.isActive !== false &&
    hasRole(actor, "PSYCHOLOGIST") &&
    hasActiveCouncil(actor, "CRP") &&
    actor.professionalId !== null &&
    actor.professionalId.trim().length > 0
  );
}

/**
 * Records `ACCESS_DENIED` for a consent term operation and throws the 403. The audit runs in its
 * own transaction of the clinic's scope, so it stays recorded although the operation fails.
 */
export async function denyConsentAccess(
  scope: TenantScope,
  actor: AuthActor,
  params: {
    readonly resource: "medical_documents" | "psychology_documents";
    readonly action: "create" | "read" | "export";
    readonly resourceId?: string | null;
    readonly patientId?: string | null;
    readonly reason: string;
    readonly userMessagePtBr: string;
    readonly clientMeta?: RequestClientMetadata | undefined;
  },
): Promise<never> {
  await scope.run((tx) =>
    recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      action: "ACCESS_DENIED",
      resourceType: "consent_term",
      resourceId: params.resourceId ?? null,
      patientId: params.patientId ?? null,
      ipAddress: params.clientMeta?.ipAddress ?? null,
      userAgent: params.clientMeta?.userAgent ?? null,
      metadata: {
        reason: params.reason,
        resource: params.resource,
        action: params.action,
      },
    }),
  );

  throw new AuthorizationError({
    actorId: actor.userId,
    resource: params.resource,
    action: params.action,
    message: params.reason,
    userMessagePtBr: params.userMessagePtBr,
  });
}
