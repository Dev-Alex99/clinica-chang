import { and, asc, desc, eq } from "drizzle-orm";
import { z } from "zod";
import {
  ciap2Codes,
  cid10Codes,
  patientConditions,
  patients,
  professionals,
  users,
} from "@/db/schema";
import type { PatientCondition } from "@/db/schema";
import { CONDITION_STATUSES } from "@/db/schema/enums";
import type { TenantScope } from "@/db/tenant-scope";
import { generateUuidV7 } from "@/db/uuid";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import type { DbOrTx } from "@/lib/audit/audit-service";
import { assertAuthorized, AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { patientIdParamSchema } from "@/lib/patients/patient-schemas";
import { PatientNotFoundError } from "@/lib/patients/patient-service";
import { ClinicalValidationError } from "./clinical-service";
import type { ProfessionalSummary } from "./clinical-service";

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const CLINICAL_CODE_REGEX = /^[A-Z0-9][A-Z0-9.-]{0,9}$/;

function normalizeOptionalText(value: unknown): unknown {
  if (typeof value !== "string") {
    return value;
  }
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}

function normalizeClinicalCode(value: unknown): unknown {
  if (typeof value !== "string") {
    return value;
  }
  const trimmed = value.trim().toUpperCase();
  return trimmed.length === 0 ? null : trimmed;
}

const optionalNullableText = (maxLength: number) =>
  z.preprocess(
    normalizeOptionalText,
    z.string().max(maxLength, `Deve ter no máximo ${maxLength} caracteres.`).nullable().optional(),
  );

const clinicalCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .min(1, "Código clínico inválido.")
  .max(10, "Código clínico deve ter no máximo 10 caracteres.")
  .regex(CLINICAL_CODE_REGEX, "Formato de código clínico inválido.");

const optionalNullableClinicalCodeSchema = z.preprocess(
  normalizeClinicalCode,
  clinicalCodeSchema.nullable().optional(),
);

const optionalNullableIsoDateSchema = z.preprocess(
  normalizeOptionalText,
  z
    .string()
    .regex(ISO_DATE_REGEX, "Data deve estar no formato AAAA-MM-DD.")
    .nullable()
    .optional(),
);

export const conditionIdParamSchema = z
  .string()
  .uuid("Identificador da condição clínica inválido.");

export const createConditionSchema = z.object({
  description: z
    .string()
    .trim()
    .min(2, "Descrição da condição clínica é obrigatória.")
    .max(500, "Descrição da condição clínica deve ter no máximo 500 caracteres."),
  cid10Code: optionalNullableClinicalCodeSchema,
  ciap2Code: optionalNullableClinicalCodeSchema,
  clinicalStatus: z
    .enum(CONDITION_STATUSES, {
      errorMap: () => ({ message: "Status clínico inválido." }),
    })
    .optional()
    .default("ACTIVE"),
  onsetDate: optionalNullableIsoDateSchema,
  diagnosedAt: optionalNullableIsoDateSchema,
  notes: optionalNullableText(2000),
});

export const patchConditionSchema = z
  .object({
    conditionId: z.string().uuid("Identificador da condição clínica inválido.").optional(),
    id: z.string().uuid("Identificador da condição clínica inválido.").optional(),
    description: z
      .string()
      .trim()
      .min(2, "Descrição da condição clínica é obrigatória.")
      .max(500, "Descrição da condição clínica deve ter no máximo 500 caracteres.")
      .optional(),
    cid10Code: optionalNullableClinicalCodeSchema,
    ciap2Code: optionalNullableClinicalCodeSchema,
    clinicalStatus: z
      .enum(CONDITION_STATUSES, {
        errorMap: () => ({ message: "Status clínico inválido." }),
      })
      .optional(),
    onsetDate: optionalNullableIsoDateSchema,
    diagnosedAt: optionalNullableIsoDateSchema,
    notes: optionalNullableText(2000),
  })
  .refine((data) => data.conditionId !== undefined || data.id !== undefined, {
    path: ["conditionId"],
    message: "Identificador da condição clínica é obrigatório.",
  })
  .refine(
    (data) =>
      data.description !== undefined ||
      data.cid10Code !== undefined ||
      data.ciap2Code !== undefined ||
      data.clinicalStatus !== undefined ||
      data.onsetDate !== undefined ||
      data.diagnosedAt !== undefined ||
      data.notes !== undefined,
    {
      message: "Informe ao menos um campo para atualização da condição clínica.",
    },
  );

export type CreateConditionInput = z.input<typeof createConditionSchema>;
export type PatchConditionInput = z.input<typeof patchConditionSchema>;

/**
 * Typed domain error mapped to HTTP 404 Not Found when a chronic condition does not exist.
 */
export class ConditionNotFoundError extends Error {
  public readonly statusCode = 404 as const;
  public readonly code = "CONDITION_NOT_FOUND" as const;
  public readonly conditionId: string;
  public readonly userMessagePtBr = "Condição clínica não encontrada.";

  constructor(conditionId: string) {
    super(`Condition ${conditionId} not found`);
    this.name = "ConditionNotFoundError";
    this.conditionId = conditionId;
  }
}

export interface PatientConditionDetail extends PatientCondition {
  readonly recordedByProfessional: ProfessionalSummary;
}

function resolveActorRole(actor: AuthActor): string {
  return actor.activeRole ?? actor.roles[0] ?? "UNKNOWN";
}

function requireActorProfessionalId(
  actor: AuthActor,
  action: "create" | "update",
): string {
  if (actor.professionalId === null || actor.professionalId.trim().length === 0) {
    throw new AuthorizationError({
      actorId: actor.userId,
      resource: "clinical_alerts",
      action,
      userMessagePtBr: "Profissional sem registro ativo no conselho para esta operação.",
    });
  }
  return actor.professionalId;
}

async function validateConditionCatalogCodes(
  dbOrTx: DbOrTx,
  cid10Code: string | null | undefined,
  ciap2Code: string | null | undefined,
): Promise<void> {
  if (cid10Code !== undefined && cid10Code !== null) {
    const [existingCid] = await dbOrTx
      .select({ code: cid10Codes.code })
      .from(cid10Codes)
      .where(and(eq(cid10Codes.code, cid10Code), eq(cid10Codes.isActive, true)))
      .limit(1);

    if (existingCid === undefined) {
      throw new ClinicalValidationError(
        `Código CID-10 não encontrado no catálogo: ${cid10Code}.`,
      );
    }
  }

  if (ciap2Code !== undefined && ciap2Code !== null) {
    const [existingCiap] = await dbOrTx
      .select({ code: ciap2Codes.code })
      .from(ciap2Codes)
      .where(and(eq(ciap2Codes.code, ciap2Code), eq(ciap2Codes.isActive, true)))
      .limit(1);

    if (existingCiap === undefined) {
      throw new ClinicalValidationError(
        `Código CIAP-2 não encontrado no catálogo: ${ciap2Code}.`,
      );
    }
  }
}

async function loadProfessionalSummary(
  dbOrTx: DbOrTx,
  professionalId: string,
): Promise<ProfessionalSummary> {
  const [profRow] = await dbOrTx
    .select({
      id: professionals.id,
      fullName: users.fullName,
      councilType: professionals.councilType,
      councilNumber: professionals.councilNumber,
      councilUf: professionals.councilUf,
      signatureTitlePt: professionals.signatureTitlePt,
    })
    .from(professionals)
    .innerJoin(users, eq(professionals.userId, users.id))
    .where(eq(professionals.id, professionalId))
    .limit(1);

  if (profRow === undefined) {
    throw new Error("Recorder professional not found");
  }

  return profRow;
}

/**
 * Lists all recorded chronic conditions for a patient.
 * Explicitly enforces `clinical_alerts` RBAC (denies SECRETARY and ADMIN-only)
 * and records a fail-closed `PATIENT_CONDITIONS_VIEWED` audit event.
 */
export async function listPatientConditions(
  scope: TenantScope,
  actor: AuthActor,
  rawPatientId: string,
  clientMeta?: RequestClientMetadata,
): Promise<readonly PatientConditionDetail[]> {
  assertAuthorized(actor, "clinical_alerts", "read");

  const patientId = patientIdParamSchema.parse(rawPatientId);

  return scope.run(async (tx) => {
    const [patient] = await tx
      .select({ id: patients.id })
      .from(patients)
      .where(eq(patients.id, patientId))
      .limit(1);

    if (patient === undefined) {
      throw new PatientNotFoundError(patientId);
    }

    const rows = await tx
      .select({
        condition: patientConditions,
        professionalId: professionals.id,
        professionalFullName: users.fullName,
        councilType: professionals.councilType,
        councilNumber: professionals.councilNumber,
        councilUf: professionals.councilUf,
        signatureTitlePt: professionals.signatureTitlePt,
      })
      .from(patientConditions)
      .innerJoin(professionals, eq(patientConditions.recordedBy, professionals.id))
      .innerJoin(users, eq(professionals.userId, users.id))
      .where(eq(patientConditions.patientId, patientId))
      .orderBy(asc(patientConditions.clinicalStatus), desc(patientConditions.createdAt));

    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      action: "PATIENT_CONDITIONS_VIEWED",
      resourceType: "patient_condition",
      resourceId: null,
      patientId,
      ipAddress: clientMeta?.ipAddress ?? null,
      userAgent: clientMeta?.userAgent ?? null,
      metadata: {
        resultCount: rows.length,
      },
    });

    return rows.map((row) => ({
      ...row.condition,
      recordedByProfessional: {
        id: row.professionalId,
        fullName: row.professionalFullName,
        councilType: row.councilType,
        councilNumber: row.councilNumber,
        councilUf: row.councilUf,
        signatureTitlePt: row.signatureTitlePt,
      },
    }));
  });
}

/**
 * Creates a chronic condition for a patient in an atomic transaction with fail-closed auditing.
 * Explicitly enforces `clinical_alerts` RBAC (denies SECRETARY and ADMIN-only).
 */
export async function createPatientCondition(
  scope: TenantScope,
  actor: AuthActor,
  rawPatientId: string,
  rawInput: CreateConditionInput,
  clientMeta?: RequestClientMetadata,
): Promise<PatientConditionDetail> {
  assertAuthorized(actor, "clinical_alerts", "create");
  const recordedBy = requireActorProfessionalId(actor, "create");

  const patientId = patientIdParamSchema.parse(rawPatientId);
  const parsed = createConditionSchema.parse(rawInput);

  const resolvedOnsetDate =
    parsed.onsetDate !== undefined ? parsed.onsetDate : (parsed.diagnosedAt ?? null);

  return scope.run(async (tx) => {
    const [patient] = await tx
      .select({ id: patients.id })
      .from(patients)
      .where(eq(patients.id, patientId))
      .limit(1);

    if (patient === undefined) {
      throw new PatientNotFoundError(patientId);
    }

    await validateConditionCatalogCodes(tx, parsed.cid10Code, parsed.ciap2Code);

    const conditionId = generateUuidV7();
    const [created] = await tx
      .insert(patientConditions)
      .values({
        id: conditionId,
        patientId,
        cid10Code: parsed.cid10Code ?? null,
        ciap2Code: parsed.ciap2Code ?? null,
        description: parsed.description,
        clinicalStatus: parsed.clinicalStatus,
        onsetDate: resolvedOnsetDate,
        notes: parsed.notes ?? null,
        recordedBy,
      })
      .returning();

    if (created === undefined) {
      throw new Error("Patient condition insert returned no row");
    }

    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      action: "PATIENT_CONDITION_CREATED",
      resourceType: "patient_condition",
      resourceId: created.id,
      patientId,
      ipAddress: clientMeta?.ipAddress ?? null,
      userAgent: clientMeta?.userAgent ?? null,
      metadata: {
        clinicalStatus: created.clinicalStatus,
        hasCid10: created.cid10Code !== null,
        hasCiap2: created.ciap2Code !== null,
      },
    });

    const profRow = await loadProfessionalSummary(tx, recordedBy);

    return {
      ...created,
      recordedByProfessional: profRow,
    };
  });
}

/**
 * Updates an existing patient chronic condition (e.g., toggling ACTIVE/REMISSION/RESOLVED status)
 * in an atomic transaction with fail-closed auditing.
 * Explicitly enforces `clinical_alerts` RBAC (denies SECRETARY and ADMIN-only).
 */
export async function updatePatientCondition(
  scope: TenantScope,
  actor: AuthActor,
  rawPatientId: string,
  rawInput: PatchConditionInput,
  clientMeta?: RequestClientMetadata,
): Promise<PatientConditionDetail> {
  assertAuthorized(actor, "clinical_alerts", "update");

  const patientId = patientIdParamSchema.parse(rawPatientId);
  const parsed = patchConditionSchema.parse(rawInput);

  const targetConditionId = parsed.conditionId ?? parsed.id;
  if (targetConditionId === undefined) {
    throw new ClinicalValidationError("Identificador da condição clínica é obrigatório.");
  }

  return scope.run(async (tx) => {
    const [existing] = await tx
      .select()
      .from(patientConditions)
      .where(
        and(
          eq(patientConditions.id, targetConditionId),
          eq(patientConditions.patientId, patientId),
        ),
      )
      .for("update")
      .limit(1);

    if (existing === undefined) {
      throw new ConditionNotFoundError(targetConditionId);
    }

    await validateConditionCatalogCodes(tx, parsed.cid10Code, parsed.ciap2Code);

    const updateValues: Partial<typeof patientConditions.$inferInsert> = {
      updatedAt: new Date(),
    };
    const updatedFields: string[] = [];

    const assign = <K extends keyof typeof patientConditions.$inferInsert>(
      key: K,
      value: (typeof patientConditions.$inferInsert)[K],
    ): void => {
      updateValues[key] = value;
      updatedFields.push(String(key));
    };

    if (parsed.description !== undefined) assign("description", parsed.description);
    if (parsed.cid10Code !== undefined) assign("cid10Code", parsed.cid10Code);
    if (parsed.ciap2Code !== undefined) assign("ciap2Code", parsed.ciap2Code);
    if (parsed.clinicalStatus !== undefined) assign("clinicalStatus", parsed.clinicalStatus);

    const resolvedOnsetDate =
      parsed.onsetDate !== undefined ? parsed.onsetDate : parsed.diagnosedAt;
    if (resolvedOnsetDate !== undefined) assign("onsetDate", resolvedOnsetDate);

    if (parsed.notes !== undefined) assign("notes", parsed.notes);

    const [updated] = await tx
      .update(patientConditions)
      .set(updateValues)
      .where(eq(patientConditions.id, targetConditionId))
      .returning();

    if (updated === undefined) {
      throw new ConditionNotFoundError(targetConditionId);
    }

    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      action: "PATIENT_CONDITION_UPDATED",
      resourceType: "patient_condition",
      resourceId: updated.id,
      patientId,
      ipAddress: clientMeta?.ipAddress ?? null,
      userAgent: clientMeta?.userAgent ?? null,
      metadata: {
        updatedFields,
        previousStatus: existing.clinicalStatus,
        clinicalStatus: updated.clinicalStatus,
      },
    });

    const profRow = await loadProfessionalSummary(tx, updated.recordedBy);

    return {
      ...updated,
      recordedByProfessional: profRow,
    };
  });
}
