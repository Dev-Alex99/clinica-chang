import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import { patientAllergyReports, patients } from "@/db/schema";
import type { AllergyReportSource, AllergyReportStatus } from "@/db/schema";
import type { TenantScope, TenantTx } from "@/db/tenant-scope";
import { generateUuidV7 } from "@/db/uuid";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import type { DbOrTx } from "@/lib/audit/audit-service";
import { assertAuthorized, AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { patientIdParamSchema } from "@/lib/patients/patient-schemas";
import { PatientNotFoundError } from "@/lib/patients/patient-service";
import { createAllergySchema } from "./clinical-schemas";
import { insertPatientAllergyWithAudit } from "./patient-allergy-insert";

/**
 * Patient-reported allergies: what the patient declared outside a consultation, kept apart from
 * `patient_allergies` until a doctor confirms or dismisses it. Visibility follows the
 * `clinical_alerts` permission exactly like recorded allergies.
 */

export const ALLERGY_REPORT_ALREADY_REVIEWED_MESSAGE = "Este relato de alergia já foi revisado.";

/** HTTP 404: no report with this id belongs to the patient. */
export class AllergyReportNotFoundError extends Error {
  public readonly statusCode = 404 as const;
  public readonly code = "ALLERGY_REPORT_NOT_FOUND" as const;
  public readonly userMessagePtBr = "Relato de alergia não encontrado.";

  constructor(reportId: string) {
    super(`Allergy report ${reportId} not found`);
    this.name = "AllergyReportNotFoundError";
  }
}

/** HTTP 409: the report already left `PENDING_REVIEW`. */
export class AllergyReportAlreadyReviewedError extends Error {
  public readonly statusCode = 409 as const;
  public readonly code = "ALLERGY_REPORT_ALREADY_REVIEWED" as const;
  public readonly userMessagePtBr = ALLERGY_REPORT_ALREADY_REVIEWED_MESSAGE;

  constructor(reportId: string) {
    super(`Allergy report ${reportId} was already reviewed`);
    this.name = "AllergyReportAlreadyReviewedError";
  }
}

export const allergyReportIdParamSchema = z.string().uuid("Identificador do relato de alergia inválido.");

export const reviewAllergyReportSchema = z.discriminatedUnion("outcome", [
  z.object({
    outcome: z.literal("CONFIRMED"),
    allergies: z
      .array(createAllergySchema)
      .min(1, "Registre ao menos uma alergia para confirmar o relato.")
      .max(10, "Registre no máximo 10 alergias por relato."),
  }),
  z.object({
    outcome: z.literal("DISMISSED"),
    reason: z
      .string()
      .trim()
      .min(5, "Informe o motivo do descarte (mínimo de 5 caracteres).")
      .max(500, "O motivo do descarte deve ter no máximo 500 caracteres."),
  }),
]);

export type ReviewAllergyReportInput = z.input<typeof reviewAllergyReportSchema>;

export interface PendingAllergyReport {
  readonly id: string;
  readonly patientId: string;
  readonly source: AllergyReportSource;
  readonly reportedText: string;
  readonly reportedAt: Date;
}

export interface ReviewedAllergyReport {
  readonly id: string;
  readonly status: Exclude<AllergyReportStatus, "PENDING_REVIEW">;
  readonly confirmedAllergyIds: readonly string[];
}

function resolveActorRole(actor: AuthActor): string {
  return actor.activeRole ?? actor.roles[0] ?? "UNKNOWN";
}

function requireReviewerProfessionalId(actor: AuthActor): string {
  if (actor.professionalId === null || actor.professionalId.trim().length === 0) {
    throw new AuthorizationError({
      actorId: actor.userId,
      resource: "clinical_alerts",
      action: "update",
      userMessagePtBr: "Profissional sem registro ativo no conselho para esta operação.",
    });
  }
  return actor.professionalId;
}

/**
 * Stores what the patient declared during public pre-registration as a pending report. Runs on
 * the onboarding transaction; the onboarding audit event covers it (without the text).
 */
export async function recordOnboardingAllergyReport(
  tx: DbOrTx,
  input: {
    readonly patientId: string;
    readonly onboardingLinkId: string;
    readonly reportedText: string;
    readonly reportedAt: Date;
  },
): Promise<void> {
  await tx.insert(patientAllergyReports).values({
    id: generateUuidV7(),
    patientId: input.patientId,
    source: "ONBOARDING",
    onboardingLinkId: input.onboardingLinkId,
    reportedText: input.reportedText,
    reportedAt: input.reportedAt,
  });
}

/** Pending (unverified) reports of a patient, oldest first, as stored now. */
export async function loadPendingAllergyReports(
  dbOrTx: DbOrTx,
  patientId: string,
): Promise<readonly PendingAllergyReport[]> {
  return dbOrTx
    .select({
      id: patientAllergyReports.id,
      patientId: patientAllergyReports.patientId,
      source: patientAllergyReports.source,
      reportedText: patientAllergyReports.reportedText,
      reportedAt: patientAllergyReports.reportedAt,
    })
    .from(patientAllergyReports)
    .where(
      and(
        eq(patientAllergyReports.patientId, patientId),
        eq(patientAllergyReports.status, "PENDING_REVIEW"),
      ),
    )
    .orderBy(asc(patientAllergyReports.reportedAt), asc(patientAllergyReports.id));
}

async function assertPatientExists(tx: TenantTx, patientId: string): Promise<void> {
  const [patient] = await tx
    .select({ id: patients.id })
    .from(patients)
    .where(eq(patients.id, patientId))
    .limit(1);
  if (patient === undefined) {
    throw new PatientNotFoundError(patientId);
  }
}

/**
 * Runs the authorization `check`; when it refuses, records `ACCESS_DENIED` on the patient's
 * allergy reports (no PHI: the reason names the operation only) before rethrowing.
 */
async function authorizeOrAuditDenial<T>(
  scope: TenantScope,
  actor: AuthActor,
  rawPatientId: string,
  clientMeta: RequestClientMetadata | undefined,
  operation: "list" | "review",
  check: () => T,
): Promise<T> {
  try {
    return check();
  } catch (error: unknown) {
    if (error instanceof AuthorizationError) {
      const patientId = patientIdParamSchema.safeParse(rawPatientId);
      // Its own transaction, so the denial stays recorded although the operation fails.
      await scope.run((tx) =>
        recordAuditEvent(tx, {
          actorId: actor.userId,
          actorRole: resolveActorRole(actor),
          action: "ACCESS_DENIED",
          resourceType: "patient_allergy_report",
          resourceId: null,
          patientId: patientId.success ? patientId.data : null,
          ipAddress: clientMeta?.ipAddress ?? null,
          userAgent: clientMeta?.userAgent ?? null,
          metadata: { reason: `Actor denied ${operation} of patient-reported allergies` },
        }),
      );
    }
    throw error;
  }
}

/** Lists a patient of the clinic's pending reports (404 for an unknown patient); audited as `PATIENT_ALLERGY_REPORTS_VIEWED` (denials as `ACCESS_DENIED`). */
export async function listPendingAllergyReports(
  scope: TenantScope,
  actor: AuthActor,
  rawPatientId: string,
  clientMeta?: RequestClientMetadata,
): Promise<readonly PendingAllergyReport[]> {
  await authorizeOrAuditDenial(scope, actor, rawPatientId, clientMeta, "list", () =>
    assertAuthorized(actor, "clinical_alerts", "read"),
  );
  const patientId = patientIdParamSchema.parse(rawPatientId);

  return scope.run(async (tx) => {
    await assertPatientExists(tx, patientId);
    const reports = await loadPendingAllergyReports(tx, patientId);
    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      action: "PATIENT_ALLERGY_REPORTS_VIEWED",
      resourceType: "patient_allergy_report",
      resourceId: null,
      patientId,
      ipAddress: clientMeta?.ipAddress ?? null,
      userAgent: clientMeta?.userAgent ?? null,
      metadata: { resultCount: reports.length },
    });
    return reports;
  });
}

/**
 * Confirms a pending report into one or more recorded allergies, or dismisses it with a reason.
 * Both outcomes are final and audited as `PATIENT_ALLERGY_REPORT_REVIEWED` (no PHI in metadata);
 * a refused review is audited as `ACCESS_DENIED`.
 */
export async function reviewAllergyReport(
  scope: TenantScope,
  actor: AuthActor,
  rawPatientId: string,
  rawReportId: string,
  rawInput: ReviewAllergyReportInput,
  clientMeta?: RequestClientMetadata,
): Promise<ReviewedAllergyReport> {
  await authorizeOrAuditDenial(scope, actor, rawPatientId, clientMeta, "review", () =>
    assertAuthorized(actor, "clinical_alerts", "update"),
  );
  const input = reviewAllergyReportSchema.parse(rawInput);
  const reviewerId = await authorizeOrAuditDenial(scope, actor, rawPatientId, clientMeta, "review", () => {
    if (input.outcome === "CONFIRMED") {
      assertAuthorized(actor, "clinical_alerts", "create");
    }
    return requireReviewerProfessionalId(actor);
  });
  const patientId = patientIdParamSchema.parse(rawPatientId);
  const reportId = allergyReportIdParamSchema.parse(rawReportId);

  return scope.run(async (tx) => {
    await assertPatientExists(tx, patientId);

    const [report] = await tx
      .select({ id: patientAllergyReports.id, status: patientAllergyReports.status })
      .from(patientAllergyReports)
      .where(and(eq(patientAllergyReports.id, reportId), eq(patientAllergyReports.patientId, patientId)))
      .for("update")
      .limit(1);
    if (report === undefined) {
      throw new AllergyReportNotFoundError(reportId);
    }
    if (report.status !== "PENDING_REVIEW") {
      throw new AllergyReportAlreadyReviewedError(reportId);
    }

    const reviewedAt = new Date();
    let reviewed: ReviewedAllergyReport;
    if (input.outcome === "CONFIRMED") {
      const confirmedAllergyIds: string[] = [];
      for (const allergy of input.allergies) {
        const created = await insertPatientAllergyWithAudit(tx, actor, patientId, reviewerId, allergy, clientMeta);
        confirmedAllergyIds.push(created.id);
      }
      await tx
        .update(patientAllergyReports)
        .set({ status: "CONFIRMED", reviewedByProfessionalId: reviewerId, reviewedAt, confirmedAllergyIds })
        .where(eq(patientAllergyReports.id, reportId));
      reviewed = { id: reportId, status: "CONFIRMED", confirmedAllergyIds };
    } else {
      await tx
        .update(patientAllergyReports)
        .set({ status: "DISMISSED", reviewedByProfessionalId: reviewerId, reviewedAt, dismissReason: input.reason })
        .where(eq(patientAllergyReports.id, reportId));
      reviewed = { id: reportId, status: "DISMISSED", confirmedAllergyIds: [] };
    }

    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      action: "PATIENT_ALLERGY_REPORT_REVIEWED",
      resourceType: "patient_allergy_report",
      resourceId: reportId,
      patientId,
      ipAddress: clientMeta?.ipAddress ?? null,
      userAgent: clientMeta?.userAgent ?? null,
      metadata:
        reviewed.status === "CONFIRMED"
          ? { outcome: "CONFIRMED", confirmedAllergyCount: reviewed.confirmedAllergyIds.length }
          : { outcome: "DISMISSED" },
    });

    return reviewed;
  });
}
