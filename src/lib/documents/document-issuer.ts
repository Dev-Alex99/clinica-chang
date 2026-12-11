import { eq } from "drizzle-orm";
import { clinicalDocuments, encounters } from "@/db/schema";
import type { ClinicalDocument } from "@/db/schema";
import type { ClinicalDocumentType } from "@/db/schema/enums";
import type { TenantScope, TenantTx } from "@/db/tenant-scope";
import { generateUuidV7 } from "@/db/uuid";
import type { AuditResourceType } from "@/lib/audit/audit-resource-types";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import { assertAuthorized, AuthorizationError } from "@/lib/auth/rbac";
import type { Resource } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import type { ClinicBranding } from "@/lib/clinic/clinic-branding";
import { openEncounterChart } from "@/lib/clinical/chart-access";
import type { PatientChart } from "@/lib/clinical/chart-access";
import type { PdfReportImage } from "@/lib/clinical/report-images/report-images-pdf-source";
import type { ClinicObjectStore } from "@/lib/storage/clinic-object-store";
import { DocumentEncounterNotFoundError, DocumentPatientMismatchError } from "./document-errors";
import { loadRenderPatient, loadRenderProfessional } from "./document-render-context";
import type { RenderPatient, RenderProfessional } from "./document-render-context";
import type { PersistedDocumentPayload } from "./document-schemas";
import { insertDocumentFileRow, storeDocumentPdf } from "./issued-document-pdf";
import { renderClinicalDocumentPdfBytes } from "./pdf-renderer";
import { controlledPrescriptionBlockedAuditMetadata } from "./prescription-issuance";
import { PrescriptionIssuanceRejectedError } from "./prescription-issuance-policy";
import { generateVerificationCode } from "./verification-code";

/**
 * The steps every document issuance shares (single document and grouped prescriptions):
 * who may issue, what is rendered, and how the PDF and its row are written.
 */

export function resolveActorRole(actor: AuthActor): string {
  return actor.activeRole ?? actor.roles[0] ?? "UNKNOWN";
}

/** Commits the ACCESS_DENIED audit in its own transaction, so it survives the error that follows. */
export async function recordAccessDenied(
  scope: TenantScope,
  actor: AuthActor,
  resourceType: AuditResourceType,
  resourceId: string | null,
  patientId: string | null,
  clientMeta: RequestClientMetadata,
  reason: string,
): Promise<void> {
  await scope.run((tx) =>
    recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      action: "ACCESS_DENIED",
      resourceType,
      resourceId,
      patientId,
      ipAddress: clientMeta.ipAddress,
      userAgent: clientMeta.userAgent,
      metadata: { reason },
    }),
  );
}

type IssuableResource = Extract<
  Resource,
  "medical_documents" | "psychology_documents" | "ultrasound_reports"
>;

/**
 * The issuing professional's id, after RBAC; a denial is audited, in its own transaction, before
 * it is thrown. Runs before the issuing transaction, which then calls {@link openDocumentIssuance}.
 */
export async function authorizeDocumentIssuer(
  scope: TenantScope,
  actor: AuthActor,
  resource: IssuableResource,
  patientId: string | undefined,
  clientMeta: RequestClientMetadata,
): Promise<string> {
  try {
    assertAuthorized(actor, resource, "create", {
      recordOwnerProfessionalId: actor.professionalId,
    });
  } catch (error: unknown) {
    if (error instanceof AuthorizationError) {
      await recordAccessDenied(
        scope,
        actor,
        resource,
        null,
        patientId ?? null,
        clientMeta,
        `Denied create on ${resource}`,
      );
    }
    throw error;
  }

  if (actor.professionalId === null || actor.professionalId.trim().length === 0) {
    await recordAccessDenied(
      scope,
      actor,
      resource,
      null,
      patientId ?? null,
      clientMeta,
      "Missing professionalId on clinical actor",
    );
    throw new AuthorizationError({
      actorId: actor.userId,
      resource,
      action: "create",
      userMessagePtBr: "Perfil profissional ativo obrigatório para emitir documentos.",
    });
  }
  return actor.professionalId;
}

export interface IssuanceContext {
  readonly issuingProfessionalId: string;
  /**
   * The chart of the encounter's patient, opened for the issuer (spec 03, ticket 20); `null` only
   * for a psychology declaration, which reads nothing of the chart.
   */
  readonly chart: PatientChart | null;
  readonly encounterRow: { readonly id: string; readonly patientId: string };
  readonly patient: RenderPatient;
  readonly professional: RenderProfessional;
}

/**
 * What the authorized issuer ({@link authorizeDocumentIssuer}) issues on, inside the issuing
 * transaction (review N5): the encounter (404 for another clinic's), its patient's chart (403
 * `CHART_ACCESS_REASON_REQUIRED` unless the issuer is the encounter's own professional with
 * today's access, or holds a reasoned grant), the patient it belongs to (422 when the request
 * names another) and the issuer as printed. The encounter is read `FOR SHARE`, so it cannot be
 * handed to another professional until the issuance commits; a pending change is waited for.
 */
export async function openDocumentIssuance(
  tx: TenantTx,
  actor: AuthActor,
  resource: IssuableResource,
  target: { readonly encounterId: string; readonly patientId?: string | undefined },
  issuingProfessionalId: string,
): Promise<IssuanceContext> {
  const [encounterRow] = await tx
    .select({ id: encounters.id, patientId: encounters.patientId })
    .from(encounters)
    .where(eq(encounters.id, target.encounterId))
    .for("share")
    .limit(1);
  if (encounterRow === undefined) {
    throw new DocumentEncounterNotFoundError(target.encounterId);
  }
  // A psychology declaration keeps its CRP rule (RBAC on the issuer); medical documents
  // go through the chart of the encounter's patient.
  const chart =
    resource === "psychology_documents"
      ? null
      : await openEncounterChart(tx, actor, encounterRow.id);
  if (chart === undefined) {
    throw new DocumentEncounterNotFoundError(target.encounterId);
  }
  if (target.patientId !== undefined && target.patientId !== encounterRow.patientId) {
    throw new DocumentPatientMismatchError();
  }
  const patient = await loadRenderPatient(tx, encounterRow.patientId);
  if (patient === undefined) {
    throw new DocumentEncounterNotFoundError(target.encounterId);
  }
  const professional = await loadRenderProfessional(tx, issuingProfessionalId);
  if (professional === undefined) {
    throw new AuthorizationError({
      actorId: actor.userId,
      resource,
      action: "create",
      userMessagePtBr: "Profissional emissor não encontrado ou inativo.",
    });
  }
  return { issuingProfessionalId, chart, encounterRow, patient, professional };
}

/** The chart a medical issuance reads (allergies, medications); never `null` outside psychology. */
export function medicalChartOf(context: IssuanceContext): PatientChart {
  if (context.chart === null) {
    throw new Error("A medical document is issued through the patient's chart");
  }
  return context.chart;
}

export interface IssuedDocumentRow {
  readonly created: ClinicalDocument;
  readonly pdfSha256: string;
}

/**
 * Renders the PDF once, writes it to the write-once store and inserts the document and its
 * `ISSUED_PDF` file row in `tx`. If the transaction then fails, the stored object is a
 * harmless orphan: its key holds the new UUIDv7.
 */
export async function renderAndInsertDocument(
  tx: TenantTx,
  clinicStore: ClinicObjectStore,
  input: {
    readonly context: IssuanceContext;
    readonly clinic: ClinicBranding;
    readonly documentType: ClinicalDocumentType;
    readonly payload: PersistedDocumentPayload;
    /** A laudo's chosen images, embedded in its PDF (spec 04, D8). */
    readonly reportImages?: readonly PdfReportImage[] | undefined;
  },
): Promise<IssuedDocumentRow> {
  const { context, documentType, payload } = input;
  const documentId = generateUuidV7();
  const verificationCode = await generateVerificationCode(tx);
  const issuedAt = new Date();
  const pdfBytes = await renderClinicalDocumentPdfBytes({
    documentType,
    verificationCode,
    issuedAt,
    clinic: input.clinic,
    patient: context.patient,
    professional: context.professional,
    payload,
    reportImages: input.reportImages,
  });
  const issuedFile = await storeDocumentPdf(clinicStore, documentId, "ISSUED_PDF", pdfBytes);

  const [created] = await tx
    .insert(clinicalDocuments)
    .values({
      id: documentId,
      encounterId: context.encounterRow.id,
      patientId: context.encounterRow.patientId,
      professionalId: context.issuingProfessionalId,
      documentType,
      payload,
      verificationCode,
      pdfSha256: issuedFile.sha256,
      issuedAt,
    })
    .returning();
  if (created === undefined) {
    throw new Error("Clinical document insert returned no row");
  }
  await insertDocumentFileRow(tx, issuedFile);
  return { created, pdfSha256: issuedFile.sha256 };
}

/** The refusal rolled the transaction back; a blocked controlled medication is still audited. */
export async function auditControlledPrescriptionBlocked(
  scope: TenantScope,
  actor: AuthActor,
  resource: IssuableResource,
  encounterRow: IssuanceContext["encounterRow"],
  clientMeta: RequestClientMetadata,
  error: unknown,
): Promise<void> {
  const blocked =
    error instanceof PrescriptionIssuanceRejectedError
      ? controlledPrescriptionBlockedAuditMetadata(error, encounterRow.id)
      : null;
  if (blocked === null) {
    return;
  }
  await scope.run((tx) =>
    recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      action: "CONTROLLED_PRESCRIPTION_BLOCKED",
      resourceType: resource,
      resourceId: null,
      patientId: encounterRow.patientId,
      ipAddress: clientMeta.ipAddress,
      userAgent: clientMeta.userAgent,
      metadata: blocked,
    }),
  );
}
