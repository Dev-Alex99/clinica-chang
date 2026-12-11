import { and, asc, desc, eq, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import {
  encounters,
  internalReferrals,
  patients,
  professionals,
  specialties,
  users,
} from "@/db/schema";
import {
  INTERNAL_REFERRAL_KINDS,
  INTERNAL_REFERRAL_STATUSES,
  INTERNAL_REFERRAL_URGENCIES,
} from "@/db/schema/enums";
import type {
  InternalReferralKind,
  InternalReferralStatus,
  InternalReferralUrgency,
} from "@/db/schema/enums";
import { generateUuidV7 } from "@/db/uuid";
import type { TenantScope, TenantTx } from "@/db/tenant-scope";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import { assertAuthorized, canAccessResource, AuthorizationError } from "@/lib/auth/rbac";
import { hasRole } from "@/lib/auth/roles";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { emitQueueNotification } from "@/lib/encounters/sse-hub";
import { PatientNotFoundError } from "@/lib/patients/patient-service";

function normalizeOptionalText(value: unknown): unknown {
  if (typeof value !== "string") {
    return value;
  }
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}

const optionalNullableUuid = (message: string) =>
  z.preprocess(
    normalizeOptionalText,
    z.string().uuid(message).nullable().optional(),
  );

const optionalNullableText = (maxLength: number) =>
  z.preprocess(
    normalizeOptionalText,
    z.string().max(maxLength, `Deve ter no máximo ${maxLength} caracteres.`).nullable().optional(),
  );

export const referralIdSchema = z
  .string()
  .uuid("Identificador do encaminhamento inválido.");

export const referralIdParamSchema = z.object({
  id: referralIdSchema,
});

export const listReferralsQuerySchema = z.object({
  status: z
    .enum(INTERNAL_REFERRAL_STATUSES, {
      errorMap: () => ({ message: "Status do encaminhamento inválido." }),
    })
    .optional(),
  kind: z
    .enum(INTERNAL_REFERRAL_KINDS, {
      errorMap: () => ({ message: "Tipo do encaminhamento inválido." }),
    })
    .optional(),
});

export const createReferralSchema = z.object({
  patientId: z.string().uuid("Identificador do paciente inválido."),
  sourceEncounterId: optionalNullableUuid("Identificador do atendimento de origem inválido."),
  kind: z.enum(INTERNAL_REFERRAL_KINDS, {
    errorMap: () => ({ message: "Tipo do encaminhamento inválido." }),
  }),
  urgency: z
    .enum(INTERNAL_REFERRAL_URGENCIES, {
      errorMap: () => ({ message: "Urgência do encaminhamento inválida." }),
    })
    .optional()
    .default("SAME_DAY"),
  targetSpecialtyId: optionalNullableUuid("Identificador da especialidade de destino inválido."),
  targetProfessionalId: optionalNullableUuid("Identificador do profissional de destino inválido."),
  suggestedDays: z
    .number()
    .int("Dias sugeridos deve ser um número inteiro.")
    .positive("Dias sugeridos deve ser maior que zero.")
    .max(3650, "Dias sugeridos deve ser no máximo 3650.")
    .nullable()
    .optional(),
  notes: optionalNullableText(2000),
});

export const RESOLVABLE_REFERRAL_STATUSES = [
  "ENQUEUED",
  "SCHEDULED",
  "DISMISSED",
] as const;

export type ResolvableReferralStatus = (typeof RESOLVABLE_REFERRAL_STATUSES)[number];

export const resolveReferralSchema = z.object({
  status: z.enum(RESOLVABLE_REFERRAL_STATUSES, {
    errorMap: () => ({
      message: "Status de resolução inválido. Utilize ENQUEUED, SCHEDULED ou DISMISSED.",
    }),
  }),
});

export type ListReferralsFilter = z.input<typeof listReferralsQuerySchema>;
export type CreateReferralInput = z.input<typeof createReferralSchema>;
export type ResolveReferralInput = z.input<typeof resolveReferralSchema>;

export interface InternalReferralItem {
  readonly id: string;
  readonly patientId: string;
  readonly patientDisplayName: string;
  readonly sourceEncounterId: string | null;
  readonly fromProfessionalId: string;
  readonly fromProfessionalName: string;
  readonly fromCouncilType: string;
  readonly targetSpecialtyId: string | null;
  readonly targetSpecialtyName: string | null;
  readonly targetProfessionalId: string | null;
  readonly targetProfessionalName: string | null;
  readonly kind: InternalReferralKind;
  readonly urgency: InternalReferralUrgency;
  readonly suggestedDays: number | null;
  readonly notes: string | null;
  readonly status: InternalReferralStatus;
  readonly resolvedByUserId: string | null;
  readonly resolvedAt: Date | null;
  readonly createdAt: Date;
}

/**
 * Typed domain error mapped to HTTP 404 Not Found when an internal referral does not exist.
 */
export class ReferralNotFoundError extends Error {
  public readonly statusCode = 404 as const;
  public readonly code = "REFERRAL_NOT_FOUND" as const;
  public readonly referralId: string;
  public readonly userMessagePtBr = "Encaminhamento interno não encontrado.";

  constructor(referralId: string) {
    super(`Internal referral ${referralId} not found`);
    this.name = "ReferralNotFoundError";
    this.referralId = referralId;
  }
}

/**
 * Typed domain error mapped to HTTP 422 Unprocessable Entity for invalid referral references.
 */
export class ReferralValidationError extends Error {
  public readonly statusCode = 422 as const;
  public readonly code = "REFERRAL_VALIDATION_ERROR" as const;
  public readonly userMessagePtBr: string;

  constructor(userMessagePtBr: string) {
    super(userMessagePtBr);
    this.name = "ReferralValidationError";
    this.userMessagePtBr = userMessagePtBr;
  }
}

/**
 * Typed domain error mapped to HTTP 409 Conflict when attempting to resolve a non-PENDING referral.
 */
export class ReferralAlreadyResolvedError extends Error {
  public readonly statusCode = 409 as const;
  public readonly code = "REFERRAL_ALREADY_RESOLVED" as const;
  public readonly referralId: string;
  public readonly currentStatus: InternalReferralStatus;
  public readonly userMessagePtBr =
    "Este encaminhamento já foi resolvido e não pode ser alterado.";

  constructor(referralId: string, currentStatus: InternalReferralStatus) {
    super(`Internal referral ${referralId} is already in status ${currentStatus}`);
    this.name = "ReferralAlreadyResolvedError";
    this.referralId = referralId;
    this.currentStatus = currentStatus;
  }
}

function resolveActorRole(actor: AuthActor): string {
  return actor.activeRole ?? actor.roles[0] ?? "UNKNOWN";
}

function resolvePatientDisplayName(fullName: string, socialName: string | null): string {
  if (socialName !== null && socialName.trim().length > 0) {
    return socialName.trim();
  }
  return fullName;
}

function requireActorProfessionalId(actor: AuthActor): string {
  if (actor.professionalId === null || actor.professionalId.trim().length === 0) {
    throw new AuthorizationError({
      actorId: actor.userId,
      resource: "internal_referrals",
      action: "create",
      userMessagePtBr: "Profissional sem registro ativo para emitir encaminhamentos internos.",
    });
  }
  return actor.professionalId;
}

async function queryReferralItems(
  dbOrTx: TenantTx,
  whereClause: ReturnType<typeof and>,
): Promise<readonly InternalReferralItem[]> {
  const fromProfessional = alias(professionals, "from_professional");
  const fromUser = alias(users, "from_user");
  const targetProfessional = alias(professionals, "target_professional");
  const targetUser = alias(users, "target_user");

  const urgencyOrderExpr = sql<number>`CASE WHEN ${internalReferrals.urgency} = 'SAME_DAY' THEN 0 ELSE 1 END`;

  const rows = await dbOrTx
    .select({
      id: internalReferrals.id,
      patientId: internalReferrals.patientId,
      patientFullName: patients.fullName,
      patientSocialName: patients.socialName,
      sourceEncounterId: internalReferrals.sourceEncounterId,
      fromProfessionalId: internalReferrals.fromProfessionalId,
      fromProfessionalName: fromUser.fullName,
      fromCouncilType: fromProfessional.councilType,
      targetSpecialtyId: internalReferrals.targetSpecialtyId,
      targetSpecialtyName: specialties.namePt,
      targetProfessionalId: internalReferrals.targetProfessionalId,
      targetProfessionalName: targetUser.fullName,
      kind: internalReferrals.kind,
      urgency: internalReferrals.urgency,
      suggestedDays: internalReferrals.suggestedDays,
      notes: internalReferrals.notes,
      status: internalReferrals.status,
      resolvedByUserId: internalReferrals.resolvedByUserId,
      resolvedAt: internalReferrals.resolvedAt,
      createdAt: internalReferrals.createdAt,
    })
    .from(internalReferrals)
    .innerJoin(patients, eq(internalReferrals.patientId, patients.id))
    .innerJoin(fromProfessional, eq(internalReferrals.fromProfessionalId, fromProfessional.id))
    .innerJoin(fromUser, eq(fromProfessional.userId, fromUser.id))
    .leftJoin(specialties, eq(internalReferrals.targetSpecialtyId, specialties.id))
    .leftJoin(targetProfessional, eq(internalReferrals.targetProfessionalId, targetProfessional.id))
    .leftJoin(targetUser, eq(targetProfessional.userId, targetUser.id))
    .where(whereClause)
    .orderBy(asc(urgencyOrderExpr), desc(internalReferrals.createdAt));

  return rows.map((row) => ({
    id: row.id,
    patientId: row.patientId,
    patientDisplayName: resolvePatientDisplayName(row.patientFullName, row.patientSocialName),
    sourceEncounterId: row.sourceEncounterId,
    fromProfessionalId: row.fromProfessionalId,
    fromProfessionalName: row.fromProfessionalName,
    fromCouncilType: row.fromCouncilType,
    targetSpecialtyId: row.targetSpecialtyId,
    targetSpecialtyName: row.targetSpecialtyName,
    targetProfessionalId: row.targetProfessionalId,
    targetProfessionalName: row.targetProfessionalName,
    kind: row.kind,
    urgency: row.urgency,
    suggestedDays: row.suggestedDays,
    notes: row.notes,
    status: row.status,
    resolvedByUserId: row.resolvedByUserId,
    resolvedAt: row.resolvedAt,
    createdAt: row.createdAt,
  }));
}

async function loadReferralItemById(
  dbOrTx: TenantTx,
  referralId: string,
): Promise<InternalReferralItem> {
  const [item] = await queryReferralItems(dbOrTx, eq(internalReferrals.id, referralId));
  if (item === undefined) {
    throw new ReferralNotFoundError(referralId);
  }
  return item;
}

/**
 * Lists internal referrals and return suggestions with joined patient,
 * professional, and specialty display names.
 * Defaults to `PENDING`, ordered by urgency (`SAME_DAY` first) then `createdAt` desc.
 */
export async function listReferrals(
  scope: TenantScope,
  actor: AuthActor,
  rawFilter: ListReferralsFilter = {},
): Promise<readonly InternalReferralItem[]> {
  assertAuthorized(actor, "internal_referrals", "read");

  const parsedFilter = listReferralsQuerySchema.parse(rawFilter);
  const effectiveStatus = parsedFilter.status ?? "PENDING";

  const conditions = [eq(internalReferrals.status, effectiveStatus)];
  if (parsedFilter.kind !== undefined) {
    conditions.push(eq(internalReferrals.kind, parsedFilter.kind));
  }

  const items = await scope.run((tx) => queryReferralItems(tx, and(...conditions)));
  return items.map((item) => (canReadReferralNotes(actor, item) ? item : { ...item, notes: null }));
}

/**
 * Free-text notes are clinical content (docs/03): reception and administration only
 * see specialty and timeframe; otherwise only the author and the targeted professional,
 * or physicians for physician-authored referrals.
 */
function canReadReferralNotes(actor: AuthActor, item: InternalReferralItem): boolean {
  if (
    actor.professionalId !== null &&
    (actor.professionalId === item.fromProfessionalId ||
      actor.professionalId === item.targetProfessionalId)
  ) {
    return true;
  }
  return canAccessResource(actor, "clinical_records", "read") && item.fromCouncilType === "CRM";
}

/**
 * Creates an internal referral or return suggestion inside an atomic transaction
 * with fail-closed `INTERNAL_REFERRAL_CREATED` audit logging and optional
 * PostgreSQL `NOTIFY clinic_queue_events` when linked to a source encounter.
 */
export async function createReferral(
  scope: TenantScope,
  actor: AuthActor,
  rawInput: CreateReferralInput,
  clientMeta?: RequestClientMetadata,
): Promise<InternalReferralItem> {
  assertAuthorized(actor, "internal_referrals", "create");
  const fromProfessionalId = requireActorProfessionalId(actor);

  const parsed = createReferralSchema.parse(rawInput);
  return scope.run((tx) => createReferralInTx(tx, actor, fromProfessionalId, parsed, clientMeta));
}

/** {@link createReferral} inside the caller's transaction, e.g. the one-click close (spec 03, D10). */
export async function createReferralInTx(
  tx: TenantTx,
  actor: AuthActor,
  fromProfessionalId: string,
  parsed: z.output<typeof createReferralSchema>,
  clientMeta?: RequestClientMetadata,
): Promise<InternalReferralItem> {
  const [patient] = await tx
    .select({ id: patients.id })
    .from(patients)
    .where(eq(patients.id, parsed.patientId))
    .limit(1);

  if (patient === undefined) {
    throw new PatientNotFoundError(parsed.patientId);
  }

  let sourceEncounter: {
    id: string;
    patientId: string;
    professionalId: string;
    roomId: string;
    status: (typeof encounters.$inferSelect)["status"];
    version: number;
  } | null = null;

  if (parsed.sourceEncounterId !== undefined && parsed.sourceEncounterId !== null) {
    const [foundEncounter] = await tx
      .select({
        id: encounters.id,
        patientId: encounters.patientId,
        professionalId: encounters.professionalId,
        roomId: encounters.roomId,
        status: encounters.status,
        version: encounters.version,
      })
      .from(encounters)
      .where(eq(encounters.id, parsed.sourceEncounterId))
      .limit(1);

    if (foundEncounter === undefined) {
      throw new ReferralValidationError("Atendimento de origem não encontrado.");
    }

    if (foundEncounter.patientId !== parsed.patientId) {
      throw new ReferralValidationError(
        "O atendimento de origem não pertence ao paciente informado.",
      );
    }

    sourceEncounter = foundEncounter;
  }

  if (parsed.targetSpecialtyId !== undefined && parsed.targetSpecialtyId !== null) {
    const [specialty] = await tx
      .select({ id: specialties.id })
      .from(specialties)
      .where(eq(specialties.id, parsed.targetSpecialtyId))
      .limit(1);

    if (specialty === undefined) {
      throw new ReferralValidationError("Especialidade de destino não encontrada.");
    }
  }

  if (parsed.targetProfessionalId !== undefined && parsed.targetProfessionalId !== null) {
    const [targetProf] = await tx
      .select({ id: professionals.id })
      .from(professionals)
      .where(eq(professionals.id, parsed.targetProfessionalId))
      .limit(1);

    if (targetProf === undefined) {
      throw new ReferralValidationError("Profissional de destino não encontrado.");
    }
  }

  const referralId = generateUuidV7();
  const [created] = await tx
    .insert(internalReferrals)
    .values({
      id: referralId,
      patientId: parsed.patientId,
      sourceEncounterId: parsed.sourceEncounterId ?? null,
      fromProfessionalId,
      targetSpecialtyId: parsed.targetSpecialtyId ?? null,
      targetProfessionalId: parsed.targetProfessionalId ?? null,
      kind: parsed.kind,
      urgency: parsed.urgency,
      suggestedDays: parsed.suggestedDays ?? null,
      notes: parsed.notes ?? null,
      status: "PENDING",
    })
    .returning();

  if (created === undefined) {
    throw new Error("Internal referral insert returned no row");
  }

  await recordAuditEvent(tx, {
    actorId: actor.userId,
    actorRole: resolveActorRole(actor),
    action: "INTERNAL_REFERRAL_CREATED",
    resourceType: "internal_referral",
    resourceId: created.id,
    patientId: created.patientId,
    ipAddress: clientMeta?.ipAddress ?? null,
    userAgent: clientMeta?.userAgent ?? null,
    metadata: {
      kind: created.kind,
      urgency: created.urgency,
      sourceEncounterId: created.sourceEncounterId,
      targetSpecialtyId: created.targetSpecialtyId,
      targetProfessionalId: created.targetProfessionalId,
      suggestedDays: created.suggestedDays,
    },
  });

  if (sourceEncounter !== null) {
    await emitQueueNotification(tx, {
      type: "ENCOUNTER_UPDATED",
      encounterId: sourceEncounter.id,
      professionalId: sourceEncounter.professionalId,
      roomId: sourceEncounter.roomId,
      status: sourceEncounter.status,
      version: sourceEncounter.version,
      timestamp: new Date().toISOString(),
    });
  }

  return loadReferralItemById(tx, created.id);
}

/**
 * Resolves a `PENDING` internal referral to `ENQUEUED`, `SCHEDULED`, or `DISMISSED`.
 * Restricted to `SECRETARY` and `ADMIN` roles with row-level locking (`FOR UPDATE`)
 * and fail-closed `INTERNAL_REFERRAL_RESOLVED` audit logging.
 */
export async function resolveReferral(
  scope: TenantScope,
  actor: AuthActor,
  rawId: string,
  rawInput: ResolveReferralInput,
  clientMeta?: RequestClientMetadata,
): Promise<InternalReferralItem> {
  if (!hasRole(actor, "ADMIN")) {
    assertAuthorized(actor, "internal_referrals", "update");
  }

  const referralId = referralIdSchema.parse(rawId);
  const parsed = resolveReferralSchema.parse(rawInput);

  return scope.run(async (tx) => {
    const [existing] = await tx
      .select()
      .from(internalReferrals)
      .where(eq(internalReferrals.id, referralId))
      .for("update")
      .limit(1);

    if (existing === undefined) {
      throw new ReferralNotFoundError(referralId);
    }

    if (existing.status !== "PENDING") {
      throw new ReferralAlreadyResolvedError(referralId, existing.status);
    }

    const resolvedAt = new Date();
    const [updated] = await tx
      .update(internalReferrals)
      .set({
        status: parsed.status,
        resolvedByUserId: actor.userId,
        resolvedAt,
      })
      .where(eq(internalReferrals.id, referralId))
      .returning();

    if (updated === undefined) {
      throw new ReferralNotFoundError(referralId);
    }

    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      action: "INTERNAL_REFERRAL_RESOLVED",
      resourceType: "internal_referral",
      resourceId: updated.id,
      patientId: updated.patientId,
      ipAddress: clientMeta?.ipAddress ?? null,
      userAgent: clientMeta?.userAgent ?? null,
      metadata: {
        previousStatus: existing.status,
        status: updated.status,
        kind: updated.kind,
      },
    });

    if (existing.sourceEncounterId !== null) {
      const [sourceEncounter] = await tx
        .select({
          id: encounters.id,
          professionalId: encounters.professionalId,
          roomId: encounters.roomId,
          status: encounters.status,
          version: encounters.version,
        })
        .from(encounters)
        .where(eq(encounters.id, existing.sourceEncounterId))
        .limit(1);

      if (sourceEncounter !== undefined) {
        await emitQueueNotification(tx, {
          type: "ENCOUNTER_UPDATED",
          encounterId: sourceEncounter.id,
          professionalId: sourceEncounter.professionalId,
          roomId: sourceEncounter.roomId,
          status: sourceEncounter.status,
          version: sourceEncounter.version,
          timestamp: new Date().toISOString(),
        });
      }
    }

    return loadReferralItemById(tx, updated.id);
  });
}
