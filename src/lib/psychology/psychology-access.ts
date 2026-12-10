import type { TenantScope } from "@/db/tenant-scope";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import type { AuditEventInput } from "@/lib/audit/audit-service";
import { assertPsychologyRecordAccess, AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";

export function resolveActorRole(actor: AuthActor): string {
  return actor.activeRole ?? actor.roles[0] ?? "UNKNOWN";
}

/**
 * Enforces strict CFP/CRP isolation using `assertPsychologyRecordAccess` and returns the
 * acting psychologist's professional id. When access is denied, writes an `ACCESS_DENIED`
 * event to the clinic's `audit_logs` (without any clinical/psychological plaintext) in its own
 * `scope.run`, so the denial stays recorded although the request then fails with 403.
 */
export async function enforcePsychologyAccess(params: {
  readonly scope: TenantScope;
  readonly actor: AuthActor;
  readonly recordOwnerProfessionalId: string | null;
  readonly attemptedAction: string;
  readonly resourceId?: string | null;
  readonly patientId?: string | null;
  readonly clientMeta?: RequestClientMetadata;
}): Promise<string> {
  try {
    assertPsychologyRecordAccess(params.actor, params.recordOwnerProfessionalId);
  } catch (error: unknown) {
    if (error instanceof AuthorizationError) {
      const denial: AuditEventInput = {
        actorId: params.actor.userId,
        actorRole: resolveActorRole(params.actor),
        action: "ACCESS_DENIED",
        resourceType: "psychology_record",
        resourceId: params.resourceId ?? null,
        patientId: params.patientId ?? null,
        ipAddress: params.clientMeta?.ipAddress ?? null,
        userAgent: params.clientMeta?.userAgent ?? null,
        metadata: {
          attemptedAction: params.attemptedAction,
          reason: "CFP_CRP_ISOLATION",
        },
      };
      await params.scope.run((tx) => recordAuditEvent(tx, denial));
    }
    throw error;
  }

  if (params.actor.professionalId === null) {
    throw new AuthorizationError({
      actorId: params.actor.userId,
      resource: "psychology_records",
      action: "read",
      userMessagePtBr: "Acesso restrito ao psicólogo responsável com registro CRP ativo.",
    });
  }

  return params.actor.professionalId;
}
