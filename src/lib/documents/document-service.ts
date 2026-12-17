import { and, eq, isNull } from "drizzle-orm";
import type { TenantScope, TenantTx } from "@/db/tenant-scope";
import { clinicalDocuments } from "@/db/schema";
import type { ClinicalDocument } from "@/db/schema";
import type { ClinicalDocumentType } from "@/db/schema/enums";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import { assertAuthorized, AuthorizationError } from "@/lib/auth/rbac";
import type { Resource } from "@/lib/auth/rbac";
import { hasActiveCouncil, hasRole } from "@/lib/auth/roles";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { getClinicBranding } from "@/lib/clinic/clinic-branding";
import { defaultAttachmentStorage } from "@/lib/attachments/attachment-service";
import type { AttachmentStorage } from "@/lib/attachments/attachment-service";
import { loadReportImagesForPdf } from "@/lib/clinical/report-images/report-images-pdf-source";
import { scopeObjectStore } from "@/lib/storage/clinic-object-store";
import type { ImmutableObjectStore } from "@/lib/storage/object-store";
import {
  auditControlledPrescriptionBlocked,
  authorizeDocumentIssuer,
  medicalChartOf,
  openDocumentIssuance,
  recordAccessDenied,
  resolveActorRole,
} from "./document-issuer";
import type { IssuanceContext } from "./document-issuer";
import { buildAnaphylaxisPlan } from "./anaphylaxis-action-plan";
import { cascadeDocumentIssuance } from "./document-issuance-cascade";
import { issueDocumentsWithPdfs } from "./document-issuance-phases";
import type { DocumentToIssue, IssuancePlan, IssuedDocument } from "./document-issuance-phases";
import { issuanceRequestHash } from "./document-issuance-requests";
import { openDocumentChart } from "./document-listing";
import { cascadeDocumentRevocation } from "./document-revocation-cascade";
import { DocumentPdfIntegrityError, getIssuedDocumentPdf } from "./issued-document-pdf";
import type { IssuedDocumentPdf } from "./issued-document-pdf";
import { ClinicalDocumentNotFoundError, DocumentRevokedError } from "./document-errors";
import type { ApprovedPrescriptionIssuance } from "./prescription-issuance";
import type { PdfReportImage } from "@/lib/clinical/report-images/report-images-pdf-source";
import {
  approvePrescriptionIssuance,
  patientAddressFactsOf,
  prescriptionIssuanceRequestOf,
  prescriptionSafetyOverrideAuditMetadata,
  withApprovedPrescription,
} from "./prescription-issuance";
import { buildIssuedDocumentPayload } from "./issued-document-payload";
import {
  createClinicalDocumentSchema,
  documentIdParamSchema,
  persistedDocumentPayloadSchema,
  revokeClinicalDocumentSchema,
} from "./document-schemas";
import type {
  CreateClinicalDocumentInput,
  PersistedDocumentPayload,
  RevokeClinicalDocumentInput,
} from "./document-schemas";

export {
  createClinicalDocumentSchema,
  documentIdParamSchema,
  listClinicalDocumentsFilterSchema,
  persistedDocumentPayloadSchema,
  revokeClinicalDocumentSchema,
} from "./document-schemas";
export type {
  CreateClinicalDocumentInput,
  ListClinicalDocumentsFilter,
  PersistedDocumentPayload,
  RevokeClinicalDocumentInput,
} from "./document-schemas";

export {
  ClinicalDocumentNotFoundError,
  DocumentEncounterNotFoundError,
  DocumentPatientMismatchError,
  DocumentRevokedError,
} from "./document-errors";

export { listClinicalDocuments } from "./document-listing";
export type {
  ClinicalDocumentListItem,
  ClinicalDocumentSummary,
  ReceptionClinicalDocumentSummary,
} from "./document-listing";

export type DownloadedClinicalDocumentPdf = IssuedDocumentPdf & {
  readonly fileName: string;
  readonly mimeType: "application/pdf";
  readonly verificationCode: string;
};

/** RBAC resources that guard clinical documents; each is also an audit resource type. */
export type DocumentResource = Extract<
  Resource,
  "medical_documents" | "psychology_documents" | "ultrasound_reports"
>;

/**
 * Maps a `clinical_documents.document_type` to its corresponding RBAC resource
 * defined in `src/lib/auth/rbac.ts`.
 */
export function resolveDocumentResource(documentType: ClinicalDocumentType): DocumentResource {
  switch (documentType) {
    case "PSYCHOLOGY_DECLARATION":
      return "psychology_documents";
    case "ULTRASOUND_REPORT":
      return "ultrasound_reports";
    case "PRESCRIPTION":
    case "MEDICAL_CERTIFICATE":
    case "REFERRAL":
    case "EXAM_REQUEST":
    case "ANAPHYLAXIS_ACTION_PLAN":
      return "medical_documents";
  }
}

function buildSafePdfFileName(
  documentType: ClinicalDocumentType,
  verificationCode: string,
): string {
  const slug = documentType.toLowerCase().replace(/[^a-z0-9_]/g, "");
  const code = verificationCode.replace(/[^A-Z0-9-]/g, "");
  return `${slug}-${code}.pdf`;
}

function parsePersistedPayload(raw: Record<string, unknown>): PersistedDocumentPayload {
  return persistedDocumentPayloadSchema.parse(raw);
}

/** The document as the scope's clinic sees it; another clinic's id is simply not found (404). */
async function findClinicalDocument(
  scope: TenantScope,
  documentId: string,
): Promise<ClinicalDocument> {
  const [document] = await scope.run((tx) =>
    tx.select().from(clinicalDocuments).where(eq(clinicalDocuments.id, documentId)).limit(1),
  );
  if (document === undefined) {
    throw new ClinicalDocumentNotFoundError(documentId);
  }
  return document;
}

/** The one document `createClinicalDocument` prints, with what its audit needs. */
interface PlannedDocument extends DocumentToIssue {
  readonly reportImages: readonly PdfReportImage[];
  readonly prescription: ApprovedPrescriptionIssuance | null;
}

/**
 * Issues a clinical document: renders its PDF once (deterministically) outside any transaction,
 * writes it to the write-once `documentStore`, then inserts the document, its `ISSUED_PDF` file
 * row and the fail-closed `DOCUMENT_CREATED` audit event in one transaction
 * (`issueDocumentsWithPdfs`).
 */
export async function createClinicalDocument(
  scope: TenantScope,
  actor: AuthActor,
  input: CreateClinicalDocumentInput,
  clientMeta: RequestClientMetadata,
  documentStore: ImmutableObjectStore,
  attachmentStorage: AttachmentStorage = defaultAttachmentStorage,
): Promise<ClinicalDocument> {
  const parsed = createClinicalDocumentSchema.parse(input);
  const resource = resolveDocumentResource(parsed.documentType);
  const validatedPayload = buildIssuedDocumentPayload(parsed);
  const issuingProfessionalId = await authorizeDocumentIssuer(
    scope,
    actor,
    resource,
    parsed.patientId,
    clientMeta,
  );
  // Set once the issuing transaction opened the chart: a blocked prescription is audited on it.
  const opened: { context: IssuanceContext | null } = { context: null };
  const clinicStore = scopeObjectStore(documentStore, scope.clinicId);

  /** What the document prints, from the data as read now; writes nothing. */
  async function planDocument(
    tx: TenantTx,
    context: IssuanceContext,
  ): Promise<IssuancePlan<PlannedDocument>> {
    const clinic = await getClinicBranding(tx);
    const prescription =
      parsed.documentType === "PRESCRIPTION"
        ? await approvePrescriptionIssuance(
            tx,
            medicalChartOf(context),
            prescriptionIssuanceRequestOf(validatedPayload, parsed.safetyOverride),
            { patientAddress: patientAddressFactsOf(context.patient), clinicPhone: clinic.phone },
          )
        : null;
    const anaphylaxisPlan =
      parsed.documentType === "ANAPHYLAXIS_ACTION_PLAN"
        ? await buildAnaphylaxisPlan(tx, medicalChartOf(context), parsed.rescueMedication)
        : null;
    const payload =
      prescription !== null
        ? withApprovedPrescription(validatedPayload, prescription)
        : anaphylaxisPlan !== null
          ? { ...validatedPayload, anaphylaxisPlan }
          : validatedPayload;
    const reportImages =
      parsed.documentType === "ULTRASOUND_REPORT"
        ? await loadReportImagesForPdf(
            tx,
            medicalChartOf(context),
            context.encounterRow.id,
            attachmentStorage,
          )
        : [];
    const document = { documentType: parsed.documentType, payload, reportImages, prescription };
    return { clinic, documents: [document] };
  }

  /** The issued document's cascade and its fail-closed audit, in the committing transaction. */
  async function recordDocument(
    tx: TenantTx,
    context: IssuanceContext,
    issued: readonly IssuedDocument<PlannedDocument>[],
  ): Promise<void> {
    const actorMeta = {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      ipAddress: clientMeta.ipAddress,
      userAgent: clientMeta.userAgent,
    };
    for (const { document, created, pdfSha256 } of issued) {
      const { payload, reportImages, prescription } = document;
      const { createdExamOrdersCount = 0 } = await cascadeDocumentIssuance(
        tx,
        context.chart,
        created,
        payload,
        actorMeta,
      );
      const auditBase = {
        ...actorMeta,
        resourceType: resource,
        resourceId: created.id,
        patientId: created.patientId,
      };
      await recordAuditEvent(tx, {
        ...auditBase,
        action: "DOCUMENT_CREATED",
        metadata: {
          documentType: created.documentType,
          encounterId: created.encounterId,
          verificationCode: created.verificationCode,
          releasedForReception: validatedPayload.releasedForReception,
          pdfSha256,
          ...(createdExamOrdersCount > 0 ? { createdExamOrdersCount } : {}),
          ...(reportImages.length > 0
            ? {
                reportImageCount: reportImages.length,
                reportImageIds: reportImages.map((image) => image.imageId),
              }
            : {}),
        },
      });
      if (prescription !== null && prescription.overriddenAlerts.length > 0) {
        await recordAuditEvent(tx, {
          ...auditBase,
          action: "PRESCRIPTION_SAFETY_OVERRIDDEN",
          metadata: prescriptionSafetyOverrideAuditMetadata(prescription.overriddenAlerts),
        });
      }
    }
  }

  // Review I1: with a key (the HTTP route requires one), a repeated request replays the document.
  // Review N5: the chart is opened in each issuing transaction, so access cannot lapse in between.
  // Ticket 04: the PDF renders between two short transactions, holding no connection.
  const { idempotencyKey } = parsed;
  try {
    const [document] = await issueDocumentsWithPdfs(scope, clinicStore, {
      open: async (tx) => {
        const context = await openDocumentIssuance(
          tx,
          actor,
          resource,
          parsed,
          issuingProfessionalId,
        );
        opened.context = context;
        return context;
      },
      request: (context) =>
        idempotencyKey === undefined
          ? null
          : {
              idempotencyKey,
              requestedByUserId: actor.userId,
              encounterId: context.encounterRow.id,
              requestSha256: issuanceRequestHash(parsed),
            },
      plan: planDocument,
      record: recordDocument,
    });
    if (document === undefined) {
      throw new Error("Issuance answered no document");
    }
    return document;
  } catch (error: unknown) {
    if (opened.context !== null) {
      await auditControlledPrescriptionBlocked(
        scope,
        actor,
        resource,
        opened.context.encounterRow,
        clientMeta,
        error,
      );
    }
    throw error;
  }
}

/**
 * Revokes an issued clinical document, cascades revocation to all active
 * `document_share_links` (and, for `EXAM_REQUEST`, cancels its `PENDING`
 * `exam_orders`), and records a fail-closed `DOCUMENT_REVOKED` audit event
 * within a single DB transaction.
 *
 * RBAC:
 * - `PSYCHOLOGY_DECLARATION`: strictly owner `PSYCHOLOGIST` (active CRP) only.
 * - Medical documents: a `DOCTOR` with active CRM, through the patient's chart (review N4: an
 *   issuer acting without an active CRM has no chart to revoke it through, so is refused).
 * - `SECRETARY` and `ADMIN`-only actors are ALWAYS denied (403 + `ACCESS_DENIED`).
 */
export async function revokeClinicalDocument(
  scope: TenantScope,
  actor: AuthActor,
  documentId: string,
  input: RevokeClinicalDocumentInput,
  clientMeta: RequestClientMetadata,
): Promise<ClinicalDocument> {
  const validDocumentId = documentIdParamSchema.parse(documentId);
  const parsedInput = revokeClinicalDocumentSchema.parse(input);
  const existing = await findClinicalDocument(scope, validDocumentId);
  const resource = resolveDocumentResource(existing.documentType);
  const isDoctor = hasRole(actor, "DOCTOR") && hasActiveCouncil(actor, "CRM");
  const isPsychologist = hasRole(actor, "PSYCHOLOGIST") && hasActiveCouncil(actor, "CRP");
  const isOwner =
    actor.professionalId !== null &&
    actor.professionalId.trim().length > 0 &&
    actor.professionalId === existing.professionalId;

  const canRevoke =
    existing.documentType === "PSYCHOLOGY_DECLARATION" ? isPsychologist && isOwner : isDoctor;

  if (!canRevoke) {
    await recordAccessDenied(
      scope,
      actor,
      resource,
      existing.id,
      existing.patientId,
      clientMeta,
      `Denied revoke on ${resource}`,
    );
    throw new AuthorizationError({
      actorId: actor.userId,
      resource,
      action: "update",
      userMessagePtBr:
        existing.documentType === "PSYCHOLOGY_DECLARATION"
          ? "Acesso negado: apenas o psicólogo emissor com registro CRP ativo pode anular esta declaração."
          : "Acesso negado: apenas um médico com CRM ativo pode anular este documento.",
    });
  }

  if (existing.revokedAt !== null) {
    throw new DocumentRevokedError(existing.id);
  }

  return scope.run(async (tx) => {
    const chart = await openDocumentChart(tx, actor, existing);
    const now = new Date();

    const [revoked] = await tx
      .update(clinicalDocuments)
      .set({
        revokedAt: now,
        revocationReason: parsedInput.reason,
      })
      .where(and(eq(clinicalDocuments.id, validDocumentId), isNull(clinicalDocuments.revokedAt)))
      .returning();

    if (revoked === undefined) {
      throw new DocumentRevokedError(validDocumentId);
    }

    const cascadeMetadata = await cascadeDocumentRevocation(tx, chart, revoked, now);

    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      action: "DOCUMENT_REVOKED",
      resourceType: resource,
      resourceId: revoked.id,
      patientId: revoked.patientId,
      ipAddress: clientMeta.ipAddress,
      userAgent: clientMeta.userAgent,
      metadata: {
        documentType: revoked.documentType,
        encounterId: revoked.encounterId,
        verificationCode: revoked.verificationCode,
        ...cascadeMetadata,
      },
    });

    return revoked;
  });
}

/**
 * Serves the stored PDF of an issued document after verifying RBAC (including
 * `releasedForReception` for `SECRETARY` and strict CFP/CRP owner isolation for
 * `PSYCHOLOGY_DECLARATION`) and recording a fail-closed `DOCUMENT_EXPORTED` audit
 * event. Never re-renders: the bytes come from `getIssuedDocumentPdf`.
 */
export async function downloadClinicalDocumentPdf(
  scope: TenantScope,
  actor: AuthActor,
  documentId: string,
  clientMeta: RequestClientMetadata,
  documentStore: ImmutableObjectStore,
): Promise<DownloadedClinicalDocumentPdf> {
  const document = await findClinicalDocument(scope, documentIdParamSchema.parse(documentId));
  const parsedPayload = parsePersistedPayload(document.payload);
  const resource = resolveDocumentResource(document.documentType);

  try {
    assertAuthorized(actor, resource, "export", {
      recordOwnerProfessionalId: document.professionalId,
      releasedForReception:
        document.documentType === "PSYCHOLOGY_DECLARATION"
          ? false
          : parsedPayload.releasedForReception,
    });
  } catch (error: unknown) {
    if (error instanceof AuthorizationError) {
      await recordAccessDenied(
        scope,
        actor,
        resource,
        document.id,
        document.patientId,
        clientMeta,
        `Denied PDF export on ${resource}`,
      );
    }
    throw error;
  }

  if (document.revokedAt !== null) {
    throw new DocumentRevokedError(document.id);
  }

  const clinicStore = scopeObjectStore(documentStore, scope.clinicId);
  const outcome = await scope.run(async (tx) => {
    await openDocumentChart(tx, actor, document);
    let pdf: IssuedDocumentPdf;
    try {
      pdf = await getIssuedDocumentPdf(tx, clinicStore, document, {
        actorId: actor.userId,
        actorRole: resolveActorRole(actor),
        resourceType: resource,
        ipAddress: clientMeta.ipAddress,
        userAgent: clientMeta.userAgent,
      });
    } catch (error: unknown) {
      if (error instanceof DocumentPdfIntegrityError) {
        // Return normally so the transaction COMMITS the integrity audit event.
        return { integrityError: error };
      }
      throw error;
    }
    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      action: "DOCUMENT_EXPORTED",
      resourceType: resource,
      resourceId: document.id,
      patientId: document.patientId,
      ipAddress: clientMeta.ipAddress,
      userAgent: clientMeta.userAgent,
      metadata: {
        documentType: document.documentType,
        verificationCode: document.verificationCode,
        releasedForReception: parsedPayload.releasedForReception,
        fileKind: pdf.fileKind,
        pdfSha256: pdf.sha256,
      },
    });
    return { pdf };
  });
  if ("integrityError" in outcome) {
    throw outcome.integrityError;
  }
  const { pdf } = outcome;

  return {
    ...pdf,
    fileName: buildSafePdfFileName(document.documentType, document.verificationCode),
    mimeType: "application/pdf",
    verificationCode: document.verificationCode,
  };
}
