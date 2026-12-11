import { extractPgErrorCode } from "@/db/pg-error";
import type { TenantScope } from "@/db/tenant-scope";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import { assertAuthorized, AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";

export class RoomNotFoundError extends Error {
  public readonly statusCode = 404 as const;
  public readonly code = "ROOM_NOT_FOUND" as const;
  public readonly roomId: string;
  public readonly userMessagePtBr = "Sala não encontrada.";

  constructor(roomId: string) {
    super(`Room ${roomId} not found`);
    this.name = "RoomNotFoundError";
    this.roomId = roomId;
  }
}

export class RoomAlreadyExistsError extends Error {
  public readonly statusCode = 409 as const;
  public readonly code = "ROOM_ALREADY_EXISTS" as const;
  public readonly roomName: string;
  public readonly userMessagePtBr = "Já existe uma sala cadastrada com este nome ou código.";

  constructor(roomName: string) {
    super(`Room already exists: ${roomName}`);
    this.name = "RoomAlreadyExistsError";
    this.roomName = roomName;
  }
}

export class SpecialtyNotFoundError extends Error {
  public readonly statusCode = 404 as const;
  public readonly code = "SPECIALTY_NOT_FOUND" as const;
  public readonly specialtyId: string;
  public readonly userMessagePtBr = "Especialidade não encontrada.";

  constructor(specialtyId: string) {
    super(`Specialty ${specialtyId} not found`);
    this.name = "SpecialtyNotFoundError";
    this.specialtyId = specialtyId;
  }
}

export class SpecialtyAlreadyExistsError extends Error {
  public readonly statusCode = 409 as const;
  public readonly code = "SPECIALTY_ALREADY_EXISTS" as const;
  public readonly specialtyName: string;
  public readonly userMessagePtBr =
    "Já existe uma especialidade cadastrada com este nome ou código.";

  constructor(specialtyName: string) {
    super(`Specialty already exists: ${specialtyName}`);
    this.name = "SpecialtyAlreadyExistsError";
    this.specialtyName = specialtyName;
  }
}

export class AdminResourceInUseError extends Error {
  public readonly statusCode = 409 as const;
  public readonly code = "ADMIN_RESOURCE_IN_USE" as const;
  public readonly resourceType: "room" | "specialty";
  public readonly resourceId: string;
  public readonly userMessagePtBr: string;

  constructor(resourceType: "room" | "specialty", resourceId: string, userMessagePtBr?: string) {
    super(`Admin ${resourceType} ${resourceId} is in use and cannot be deleted`);
    this.name = "AdminResourceInUseError";
    this.resourceType = resourceType;
    this.resourceId = resourceId;
    this.userMessagePtBr =
      userMessagePtBr ??
      (resourceType === "room"
        ? "Esta sala já possui agendamentos, atendimentos ou profissionais vinculados e não pode ser excluída permanentemente. Utilize 'Inativar' para desabilitá-la."
        : "Esta especialidade já possui agendamentos, atendimentos, prontuários ou profissionais vinculados e não pode ser excluída permanentemente. Utilize 'Inativar' para desabilitá-la.");
  }
}

export interface DeletedAdminResource {
  readonly id: string;
  readonly code: string;
  readonly namePt: string;
}

export function isPgUniqueViolation(error: unknown): boolean {
  return extractPgErrorCode(error) === "23505";
}

export function isPgForeignKeyViolation(error: unknown): boolean {
  return extractPgErrorCode(error) === "23503";
}

export function resolveActorRole(actor: AuthActor): string {
  return actor.activeRole ?? actor.roles[0] ?? "UNKNOWN";
}

/**
 * Authorizes a change to the clinic's configuration. A refusal is audited as `ACCESS_DENIED` in
 * its own transaction of the clinic's scope, so the record survives the error that follows.
 */
export async function authorizeClinicConfigChange(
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
          resourceType: "clinic_config",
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
