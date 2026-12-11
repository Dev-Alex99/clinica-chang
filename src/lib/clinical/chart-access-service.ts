import { z } from "zod";
import { chartAccessGrants } from "@/db/schema";
import type { TenantScope, TenantTx } from "@/db/tenant-scope";
import { generateUuidV7 } from "@/db/uuid";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import { AuthorizationError, canAccessResource } from "@/lib/auth/rbac";
import { hasActiveCouncil, hasRole } from "@/lib/auth/roles";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { patientIdParamSchema } from "@/lib/patients/patient-schemas";
import { endOfClinicDay, requireClinicPatient, resolveChartAccess } from "./chart-access";
import type { ChartAccess } from "./chart-access";
import { CHART_ACCESS_NOTE_MAX_LENGTH, CHART_ACCESS_REASONS } from "./chart-access-reasons";
import type { ChartAccessReason } from "./chart-access-reasons";

export const grantChartAccessSchema = z
  .object({
    patientId: patientIdParamSchema,
    reasonCode: z.enum(CHART_ACCESS_REASONS, {
      errorMap: () => ({ message: "Selecione o motivo do acesso." }),
    }),
    reasonNote: z
      .string()
      .trim()
      .max(
        CHART_ACCESS_NOTE_MAX_LENGTH,
        `Descreva o motivo em até ${CHART_ACCESS_NOTE_MAX_LENGTH} caracteres.`,
      )
      .nullish()
      .transform((note) =>
        note === undefined || note === null || note.length === 0 ? null : note,
      ),
  })
  .refine((input) => input.reasonCode !== "OTHER" || input.reasonNote !== null, {
    message: "Descreva o motivo do acesso.",
    path: ["reasonNote"],
  });

export type GrantChartAccessInput = z.input<typeof grantChartAccessSchema>;

export interface ChartAccessGrantResult {
  readonly grantId: string;
  readonly expiresAt: Date;
}

/** The professional profile of a clinician who may hold a chart: a doctor (CRM) or a psychologist (CRP). */
function requireClinicianProfessionalId(actor: AuthActor): string {
  const isClinician =
    canAccessResource(actor, "clinical_records", "read") ||
    (hasRole(actor, "PSYCHOLOGIST") && hasActiveCouncil(actor, "CRP"));
  if (!isClinician || actor.professionalId === null || actor.professionalId.trim().length === 0) {
    throw new AuthorizationError({
      actorId: actor.userId,
      resource: "clinical_records",
      action: "read",
      userMessagePtBr: "Apenas médicos e psicólogos acessam o prontuário.",
    });
  }
  return actor.professionalId;
}

/**
 * Records a reasoned access to a patient's chart outside an assigned encounter (spec 03, D5),
 * valid until the end of the clinic day that contains `now`. Audits `CHART_ACCESS_GRANTED` with
 * the reason code only: the free note may hold PHI and stays in the grant row.
 */
export async function grantChartAccess(
  scope: TenantScope,
  actor: AuthActor,
  rawInput: GrantChartAccessInput,
  clientMeta?: RequestClientMetadata,
  now: Date = new Date(),
): Promise<ChartAccessGrantResult> {
  const professionalId = requireClinicianProfessionalId(actor);
  const input = grantChartAccessSchema.parse(rawInput);

  return scope.run(async (tx) => {
    await requireClinicPatient(tx, input.patientId);
    return insertChartAccessGrant(tx, actor, { professionalId, ...input }, clientMeta, now);
  });
}

/**
 * Inserts a grant valid until the end of the clinic day of `now` and audits
 * `CHART_ACCESS_GRANTED` with the reason code (plus `extraMetadata`, ids only) on the caller's
 * transaction. The caller has checked the actor and that the patient is the clinic's.
 */
export async function insertChartAccessGrant(
  tx: TenantTx,
  actor: AuthActor,
  grant: {
    readonly professionalId: string;
    readonly patientId: string;
    readonly reasonCode: ChartAccessReason;
    readonly reasonNote: string | null;
  },
  clientMeta: RequestClientMetadata | undefined,
  now: Date,
  extraMetadata: Readonly<Record<string, string>> = {},
): Promise<ChartAccessGrantResult> {
  const grantId = generateUuidV7();
  const expiresAt = endOfClinicDay(now);
  await tx.insert(chartAccessGrants).values({
    id: grantId,
    userId: actor.userId,
    professionalId: grant.professionalId,
    patientId: grant.patientId,
    reasonCode: grant.reasonCode,
    reasonNote: grant.reasonNote,
    grantedAt: now,
    expiresAt,
  });
  await recordAuditEvent(tx, {
    actorId: actor.userId,
    actorRole: actor.activeRole ?? actor.roles[0] ?? "UNKNOWN",
    action: "CHART_ACCESS_GRANTED",
    resourceType: "chart_access_grant",
    resourceId: grantId,
    patientId: grant.patientId,
    ipAddress: clientMeta?.ipAddress ?? null,
    userAgent: clientMeta?.userAgent ?? null,
    metadata: { ...extraMetadata, reasonCode: grant.reasonCode },
  });
  return { grantId, expiresAt };
}

/**
 * Where the patient search sends a clinician (spec 03, D5): the workspace of today's assigned
 * encounter, or the read-only chart, which asks for a reason when there is no grant. Reads no
 * chart content, so it audits nothing; a patient of another clinic is 404.
 */
export async function getChartAccessStatus(
  scope: TenantScope,
  actor: AuthActor,
  rawPatientId: string,
): Promise<ChartAccess> {
  requireClinicianProfessionalId(actor);
  const patientId = patientIdParamSchema.parse(rawPatientId);
  return scope.run(async (tx) => {
    await requireClinicPatient(tx, patientId);
    return resolveChartAccess(tx, actor, patientId);
  });
}
