import { hasActiveCouncil, hasRole, type AuthActor } from "./roles";

export const RESOURCES = [
  "patients",
  "clinical_alerts",
  "appointments",
  "encounters",
  "pre_triage",
  "clinical_records",
  "psychology_records",
  "ultrasound_reports",
  "medical_documents",
  "psychology_documents",
  "internal_referrals",
  "audit_logs",
  "clinic_config",
] as const;

export type Resource = (typeof RESOURCES)[number];

export const ACTIONS = ["create", "read", "update", "delete", "sign", "export"] as const;

export type Action = (typeof ACTIONS)[number];

export type ClinicalRecordStatus = "DRAFT" | "SIGNED";

export interface AccessContext {
  /** Professional ID that owns the target record, appointment, or queue item. */
  readonly recordOwnerProfessionalId?: string | null;
  /** Formal care transfer (Transferência de Cuidado) recipient professional ID for psychology records. */
  readonly authorizedTransferToProfessionalId?: string | null;
  /** Lifecycle status of clinical or psychological records; SIGNED records are immutable (CFM/CFP). */
  readonly recordStatus?: ClinicalRecordStatus;
  /** Whether a physician explicitly released a report/document PDF for reception delivery. */
  readonly releasedForReception?: boolean;
  /** Whether reception pre-triage (vital signs) is enabled by clinic configuration (default: true). */
  readonly preTriageEnabledForReception?: boolean;
  /** Whether the patient authorized sharing basic allergy alerts with psychology (default: false). */
  readonly allergyAlertsSharedWithPsychology?: boolean;
  /** Target user ID when evaluating self-only audit log read access. */
  readonly targetUserId?: string | null;
}

export interface PsychologyAccessOptions {
  /** Professional ID granted explicit care transfer (Transferência de Cuidado). */
  readonly authorizedTransferToProfessionalId?: string | null;
}

/**
 * Typed domain authorization error mapped to HTTP 403 Forbidden.
 * Contains a safe pt-BR user-facing message without exposing internal details.
 */
export class AuthorizationError extends Error {
  public readonly statusCode = 403 as const;
  /** `CHART_ACCESS_REASON_REQUIRED` for a chart opened without a basis (spec 03, ticket 20). */
  public readonly code: "FORBIDDEN" | "CHART_ACCESS_REASON_REQUIRED" = "FORBIDDEN";
  public readonly resource: Resource;
  public readonly action: Action;
  public readonly actorId: string;
  public readonly userMessagePtBr: string;

  constructor(params: {
    actorId: string;
    resource: Resource;
    action: Action;
    message?: string;
    userMessagePtBr?: string;
  }) {
    super(
      params.message ??
        `Actor ${params.actorId} is not authorized to ${params.action} ${params.resource}`,
    );
    this.name = "AuthorizationError";
    this.actorId = params.actorId;
    this.resource = params.resource;
    this.action = params.action;
    this.userMessagePtBr =
      params.userMessagePtBr ?? "Acesso negado para esta operação.";
  }
}

function isDoctorWithCrm(actor: AuthActor): boolean {
  return hasRole(actor, "DOCTOR") && hasActiveCouncil(actor, "CRM");
}

function isPsychologistWithCrp(actor: AuthActor): boolean {
  return hasRole(actor, "PSYCHOLOGIST") && hasActiveCouncil(actor, "CRP");
}

function isOwner(actor: AuthActor, ownerProfessionalId: string | null | undefined): boolean {
  if (actor.professionalId === null || actor.professionalId.trim().length === 0) {
    return false;
  }
  if (ownerProfessionalId === undefined || ownerProfessionalId === null) {
    return false;
  }
  return actor.professionalId === ownerProfessionalId;
}

function matchesOwnerIfSpecified(
  actor: AuthActor,
  ownerProfessionalId: string | null | undefined,
): boolean {
  if (ownerProfessionalId === undefined) {
    return true;
  }
  return isOwner(actor, ownerProfessionalId);
}

/**
 * Strict CFP/CRP isolation guard (Resolução CFP nº 01/2009 & LGPD).
 *
 * Returns true ONLY if:
 * 1. The actor is active and holds the PSYCHOLOGIST role;
 * 2. The actor has an active CRP registration (councilType === "CRP") and valid professionalId;
 * 3. The actor owns the psychology record OR holds an explicit authorized care transfer.
 *
 * Explicitly denies ADMIN, SECRETARY, and DOCTOR — including dual-role ADMIN + DOCTOR users.
 */
export function canAccessPsychologyRecord(
  actor: AuthActor,
  recordOwnerProfessionalId: string | null,
  options?: PsychologyAccessOptions,
): boolean {
  if (!isPsychologistWithCrp(actor)) {
    return false;
  }

  if (recordOwnerProfessionalId === null || recordOwnerProfessionalId.trim().length === 0) {
    return false;
  }

  if (actor.professionalId === recordOwnerProfessionalId) {
    return true;
  }

  const transferRecipient = options?.authorizedTransferToProfessionalId;
  if (
    transferRecipient !== undefined &&
    transferRecipient !== null &&
    transferRecipient.trim().length > 0 &&
    actor.professionalId === transferRecipient
  ) {
    return true;
  }

  return false;
}

/**
 * Asserts strict CFP/CRP access to a psychology record, throwing AuthorizationError (403) otherwise.
 */
export function assertPsychologyRecordAccess(
  actor: AuthActor,
  recordOwnerProfessionalId: string | null,
  options?: PsychologyAccessOptions,
): void {
  if (!canAccessPsychologyRecord(actor, recordOwnerProfessionalId, options)) {
    throw new AuthorizationError({
      actorId: actor.userId,
      resource: "psychology_records",
      action: "read",
      message: `Actor ${actor.userId} denied access to isolated psychology record`,
      userMessagePtBr:
        "Acesso restrito ao psicólogo responsável com registro CRP ativo.",
    });
  }
}

/**
 * Pure, deny-by-default RBAC policy evaluator enforcing docs/03-roles-y-permisos.md.
 */
export function canAccessResource(
  actor: AuthActor,
  resource: Resource,
  action: Action,
  context?: AccessContext,
): boolean {
  if (actor.isActive === false || actor.roles.length === 0) {
    return false;
  }

  const isSecretary = hasRole(actor, "SECRETARY");
  const isAdmin = hasRole(actor, "ADMIN");
  const isDoctor = isDoctorWithCrm(actor);
  const isPsychologist = isPsychologistWithCrp(actor);

  switch (resource) {
    case "patients": {
      switch (action) {
        case "create":
          return isSecretary;
        case "read":
          return (
            isSecretary ||
            isAdmin ||
            hasRole(actor, "DOCTOR") ||
            hasRole(actor, "PSYCHOLOGIST")
          );
        case "update":
          return isSecretary || hasRole(actor, "DOCTOR");
        case "delete":
        case "sign":
        case "export":
          return false;
      }
    }

    case "clinical_alerts": {
      switch (action) {
        case "create":
        case "update":
          return isDoctor;
        case "read":
          return (
            isDoctor ||
            (isPsychologist && context?.allergyAlertsSharedWithPsychology === true)
          );
        case "delete":
        case "sign":
        case "export":
          return false;
      }
    }

    case "appointments": {
      switch (action) {
        case "create":
          return isSecretary || isAdmin || isDoctor || isPsychologist;
        case "update":
        case "delete":
          return isSecretary || isAdmin;
        case "read":
          if (isSecretary || isAdmin) {
            return true;
          }
          if (hasRole(actor, "DOCTOR") || hasRole(actor, "PSYCHOLOGIST")) {
            return matchesOwnerIfSpecified(actor, context?.recordOwnerProfessionalId);
          }
          return false;
        case "sign":
        case "export":
          return false;
      }
    }

    case "encounters": {
      switch (action) {
        case "create":
        case "delete":
          return isSecretary;
        case "read":
          if (isSecretary || isAdmin) {
            return true;
          }
          if (hasRole(actor, "DOCTOR") || hasRole(actor, "PSYCHOLOGIST")) {
            return matchesOwnerIfSpecified(actor, context?.recordOwnerProfessionalId);
          }
          return false;
        case "update":
          if (isSecretary) {
            return true;
          }
          if (hasRole(actor, "DOCTOR") || hasRole(actor, "PSYCHOLOGIST")) {
            return matchesOwnerIfSpecified(actor, context?.recordOwnerProfessionalId);
          }
          return false;
        case "sign":
        case "export":
          return false;
      }
    }

    case "pre_triage": {
      switch (action) {
        case "create":
        case "read":
        case "update":
          return (
            isDoctor ||
            (isSecretary && context?.preTriageEnabledForReception !== false)
          );
        case "delete":
        case "sign":
        case "export":
          return false;
      }
    }

    case "clinical_records": {
      if (!isDoctor) {
        return false;
      }
      switch (action) {
        case "create":
        case "read":
        case "export":
          return true;
        case "update":
        case "sign":
          return (
            context?.recordStatus !== "SIGNED" &&
            matchesOwnerIfSpecified(actor, context?.recordOwnerProfessionalId)
          );
        case "delete":
          return false;
      }
    }

    case "psychology_records": {
      if (!isPsychologist) {
        return false;
      }
      switch (action) {
        case "create":
          return matchesOwnerIfSpecified(actor, context?.recordOwnerProfessionalId);
        case "read":
        case "export":
          return canAccessPsychologyRecord(
            actor,
            context?.recordOwnerProfessionalId ?? null,
            context?.authorizedTransferToProfessionalId !== undefined
              ? {
                  authorizedTransferToProfessionalId:
                    context.authorizedTransferToProfessionalId,
                }
              : undefined,
          );
        case "update":
        case "sign":
          return (
            context?.recordStatus !== "SIGNED" &&
            isOwner(actor, context?.recordOwnerProfessionalId)
          );
        case "delete":
          return false;
      }
    }

    case "ultrasound_reports": {
      switch (action) {
        case "create":
        case "read":
          return isDoctor;
        case "update":
        case "sign":
          return (
            isDoctor &&
            context?.recordStatus !== "SIGNED" &&
            matchesOwnerIfSpecified(actor, context?.recordOwnerProfessionalId)
          );
        case "export":
          return (
            isDoctor || (isSecretary && context?.releasedForReception === true)
          );
        case "delete":
          return false;
      }
    }

    case "medical_documents": {
      switch (action) {
        case "create":
        case "read":
          return isDoctor;
        case "update":
        case "sign":
          return (
            isDoctor &&
            context?.recordStatus !== "SIGNED" &&
            matchesOwnerIfSpecified(actor, context?.recordOwnerProfessionalId)
          );
        case "export":
          return (
            isDoctor || (isSecretary && context?.releasedForReception === true)
          );
        case "delete":
          return false;
      }
    }

    case "psychology_documents": {
      if (!isPsychologist) {
        return false;
      }
      switch (action) {
        case "create":
          return matchesOwnerIfSpecified(actor, context?.recordOwnerProfessionalId);
        case "read":
        case "export":
          return canAccessPsychologyRecord(
            actor,
            context?.recordOwnerProfessionalId ?? null,
            context?.authorizedTransferToProfessionalId !== undefined
              ? {
                  authorizedTransferToProfessionalId:
                    context.authorizedTransferToProfessionalId,
                }
              : undefined,
          );
        case "update":
        case "sign":
          return (
            context?.recordStatus !== "SIGNED" &&
            isOwner(actor, context?.recordOwnerProfessionalId)
          );
        case "delete":
          return false;
      }
    }

    case "internal_referrals": {
      switch (action) {
        case "create":
          return isDoctor || isPsychologist;
        case "read":
          return (
            isSecretary ||
            isAdmin ||
            hasRole(actor, "DOCTOR") ||
            hasRole(actor, "PSYCHOLOGIST")
          );
        case "update":
          return isSecretary;
        case "delete":
        case "sign":
        case "export":
          return false;
      }
    }

    case "audit_logs": {
      switch (action) {
        case "read":
          if (isAdmin) {
            return true;
          }
          if (hasRole(actor, "DOCTOR") || hasRole(actor, "PSYCHOLOGIST")) {
            return (
              context?.targetUserId !== undefined &&
              context.targetUserId !== null &&
              context.targetUserId === actor.userId
            );
          }
          return false;
        case "export":
          return isAdmin;
        case "create":
        case "update":
        case "delete":
        case "sign":
          return false;
      }
    }

    case "clinic_config": {
      switch (action) {
        case "create":
        case "update":
        case "delete":
          return isAdmin;
        case "read":
          return (
            isAdmin || hasRole(actor, "DOCTOR") || hasRole(actor, "PSYCHOLOGIST")
          );
        case "sign":
        case "export":
          return false;
      }
    }
  }
}

/**
 * Asserts that an actor is authorized to perform an action on a resource,
 * throwing a typed AuthorizationError (HTTP 403) when denied.
 */
export function assertAuthorized(
  actor: AuthActor,
  resource: Resource,
  action: Action,
  context?: AccessContext,
): void {
  if (!canAccessResource(actor, resource, action, context)) {
    const userMessagePtBr =
      resource === "psychology_records" || resource === "psychology_documents"
        ? "Acesso restrito ao psicólogo responsável com registro CRP ativo."
        : "Acesso negado para esta operação.";

    throw new AuthorizationError({
      actorId: actor.userId,
      resource,
      action,
      userMessagePtBr,
    });
  }
}
