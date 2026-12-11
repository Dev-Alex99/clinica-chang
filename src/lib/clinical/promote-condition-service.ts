import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { lockPatient } from "@/db/row-locks";
import { ciap2Codes, cid10Codes, clinicalRecords, patientConditions } from "@/db/schema";
import type { PatientCondition } from "@/db/schema";
import type { TenantScope, TenantTx } from "@/db/tenant-scope";
import { generateUuidV7 } from "@/db/uuid";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import { assertAuthorized, AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import type { PatientChart } from "./chart-access";
import { ClinicalRecordNotFoundError, ClinicalValidationError } from "./clinical-errors";
import { openClinicalRecordChart } from "./clinical-record-reads";
import { clinicalRecordIdParamSchema } from "./clinical-schemas";

export const PROMOTABLE_CODE_SYSTEMS = ["CID10", "CIAP2"] as const;
export type PromotableCodeSystem = (typeof PROMOTABLE_CODE_SYSTEMS)[number];

export const promoteRecordCodeSchema = z.object({
  system: z.enum(PROMOTABLE_CODE_SYSTEMS, {
    errorMap: () => ({ message: "Sistema de codificação inválido." }),
  }),
  code: z
    .string()
    .trim()
    .toUpperCase()
    .min(1, "Código clínico inválido.")
    .max(10, "Código clínico deve ter no máximo 10 caracteres.")
    .regex(/^[A-Z0-9][A-Z0-9.-]{0,9}$/, "Formato de código clínico inválido."),
});

export type PromoteRecordCodeInput = z.input<typeof promoteRecordCodeSchema>;

export interface PromotedCondition {
  readonly condition: PatientCondition;
  /** `false` when the code already was an active problem: nothing was written but the audit event. */
  readonly created: boolean;
}

function todayInBahia(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Bahia" }).format(new Date());
}

async function catalogueDescription(
  tx: TenantTx,
  system: PromotableCodeSystem,
  code: string,
): Promise<string> {
  const [entry] =
    system === "CID10"
      ? await tx
          .select({ descriptionPt: cid10Codes.descriptionPt })
          .from(cid10Codes)
          .where(and(eq(cid10Codes.code, code), eq(cid10Codes.isActive, true)))
          .limit(1)
      : await tx
          .select({ descriptionPt: ciap2Codes.descriptionPt })
          .from(ciap2Codes)
          .where(and(eq(ciap2Codes.code, code), eq(ciap2Codes.isActive, true)))
          .limit(1);
  if (entry === undefined) {
    const label = system === "CID10" ? "CID-10" : "CIAP-2";
    throw new ClinicalValidationError(`Código ${label} não encontrado no catálogo: ${code}.`);
  }
  return entry.descriptionPt;
}

/**
 * Promotes a CID-10 or CIAP-2 code of the actor's own prontuário (draft or signed) to an active
 * problem of the patient, inside the caller's transaction, so the one-click close (spec 03, D10)
 * can run it next to the signature. An ACTIVE problem with the same code is returned, not doubled.
 */
export async function promoteRecordCodeInTx(
  tx: TenantTx,
  actor: AuthActor,
  chart: PatientChart,
  clinicalRecordId: string,
  input: z.output<typeof promoteRecordCodeSchema>,
  clientMeta?: RequestClientMetadata,
): Promise<PromotedCondition> {
  assertAuthorized(actor, "clinical_alerts", "create");

  const [record] = await tx
    .select({
      patientId: clinicalRecords.patientId,
      professionalId: clinicalRecords.professionalId,
      primaryCid10Code: clinicalRecords.primaryCid10Code,
      secondaryCid10Codes: clinicalRecords.secondaryCid10Codes,
      ciap2Codes: clinicalRecords.ciap2Codes,
    })
    .from(clinicalRecords)
    .where(eq(clinicalRecords.id, clinicalRecordId))
    .limit(1);
  if (record === undefined || record.patientId !== chart.patientId) {
    throw new ClinicalRecordNotFoundError(clinicalRecordId);
  }
  if (actor.professionalId === null || actor.professionalId !== record.professionalId) {
    throw new AuthorizationError({
      actorId: actor.userId,
      resource: "clinical_alerts",
      action: "create",
      userMessagePtBr:
        "Somente o autor do prontuário pode adicionar seus códigos aos problemas ativos.",
    });
  }

  const description = await catalogueDescription(tx, input.system, input.code);
  // Review N1: the problem names the prontuário as its source, so the code must be one of its own.
  const recordCodes =
    input.system === "CID10"
      ? [record.primaryCid10Code, ...record.secondaryCid10Codes]
      : record.ciap2Codes;
  if (!recordCodes.includes(input.code)) {
    throw new ClinicalValidationError(`O código ${input.code} não consta deste prontuário.`);
  }

  // Serializes promotions for the patient, so two concurrent requests cannot both insert.
  await lockPatient(tx, record.patientId);

  const codeColumn =
    input.system === "CID10" ? patientConditions.cid10Code : patientConditions.ciap2Code;
  const [existing] = await tx
    .select()
    .from(patientConditions)
    .where(
      and(
        eq(patientConditions.patientId, record.patientId),
        eq(patientConditions.clinicalStatus, "ACTIVE"),
        eq(codeColumn, input.code),
      ),
    )
    .limit(1);

  const condition =
    existing ??
    (
      await tx
        .insert(patientConditions)
        .values({
          id: generateUuidV7(),
          patientId: record.patientId,
          cid10Code: input.system === "CID10" ? input.code : null,
          ciap2Code: input.system === "CIAP2" ? input.code : null,
          description,
          clinicalStatus: "ACTIVE",
          onsetDate: todayInBahia(),
          recordedBy: record.professionalId,
          sourceClinicalRecordId: clinicalRecordId,
        })
        .returning()
    )[0];
  if (condition === undefined) {
    throw new Error("Patient condition insert returned no row");
  }

  await recordAuditEvent(tx, {
    actorId: actor.userId,
    actorRole: actor.activeRole ?? actor.roles[0] ?? "UNKNOWN",
    action: "PATIENT_CONDITION_PROMOTED_FROM_RECORD",
    resourceType: "patient_condition",
    resourceId: condition.id,
    patientId: record.patientId,
    ipAddress: clientMeta?.ipAddress ?? null,
    userAgent: clientMeta?.userAgent ?? null,
    metadata: { clinicalRecordId, codeSystem: input.system, alreadyActive: existing !== undefined },
  });

  return { condition, created: existing === undefined };
}

/** `POST /api/v1/clinical-records/:id/promote-code` (spec 03, D4), in its own transaction. */
export async function promoteRecordCodeToProblem(
  scope: TenantScope,
  actor: AuthActor,
  rawClinicalRecordId: string,
  rawInput: PromoteRecordCodeInput,
  clientMeta?: RequestClientMetadata,
): Promise<PromotedCondition> {
  assertAuthorized(actor, "clinical_alerts", "create");
  const clinicalRecordId = clinicalRecordIdParamSchema.parse(rawClinicalRecordId);
  const input = promoteRecordCodeSchema.parse(rawInput);
  return scope.run(async (tx) =>
    promoteRecordCodeInTx(
      tx,
      actor,
      await openClinicalRecordChart(tx, actor, clinicalRecordId),
      clinicalRecordId,
      input,
      clientMeta,
    ),
  );
}
