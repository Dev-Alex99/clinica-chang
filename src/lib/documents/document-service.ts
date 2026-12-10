import { and, desc, eq, inArray, isNull, ne } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { TenantScope } from "@/db/tenant-scope";
import {
  clinicalDocuments,
  encounters,
  examOrders,
  professionals,
  users,
} from "@/db/schema";
import type { ClinicalDocument } from "@/db/schema";
import type { ClinicalDocumentType } from "@/db/schema/enums";
import { generateUuidV7 } from "@/db/uuid";
import type { AuditResourceType } from "@/lib/audit/audit-resource-types";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import { assertAuthorized, AuthorizationError } from "@/lib/auth/rbac";
import type { Resource } from "@/lib/auth/rbac";
import { hasActiveCouncil, hasRole } from "@/lib/auth/roles";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { getClinicBranding } from "@/lib/clinic/clinic-branding";
import { scopeObjectStore } from "@/lib/storage/clinic-object-store";
import type { ImmutableObjectStore } from "@/lib/storage/object-store";
import {
  loadRenderPatient,
  loadRenderProfessional,
} from "./document-render-context";
import { cascadeDocumentRevocation } from "./document-revocation-cascade";
import {
  DocumentPdfIntegrityError,
  getIssuedDocumentPdf,
  insertDocumentFileRow,
  storeDocumentPdf,
} from "./issued-document-pdf";
import type { IssuedDocumentPdf } from "./issued-document-pdf";
import { renderClinicalDocumentPdfBytes, resolveDocumentTitlePt } from "./pdf-renderer";
import {
  ClinicalDocumentNotFoundError,
  DocumentEncounterNotFoundError,
  DocumentPatientMismatchError,
  DocumentRevokedError,
} from "./document-errors";
import {
  approvePrescriptionIssuance,
  controlledPrescriptionBlockedAuditMetadata,
  patientAddressFactsOf,
  prescriptionIssuanceRequestOf,
  prescriptionSafetyOverrideAuditMetadata,
  withApprovedPrescription,
} from "./prescription-issuance";
import { PrescriptionIssuanceRejectedError } from "./prescription-issuance-policy";
import { generateVerificationCode } from "./verification-code";
import { buildIssuedDocumentPayload } from "./issued-document-payload";
import {
  createClinicalDocumentSchema,
  documentIdParamSchema,
  listClinicalDocumentsFilterSchema,
  persistedDocumentPayloadSchema,
  revokeClinicalDocumentSchema,
} from "./document-schemas";
import type {
  CreateClinicalDocumentInput,
  ListClinicalDocumentsFilter,
  PersistedDocumentPayload,
  RevokeClinicalDocumentInput,
} from "./document-schemas";

const MEDICAL_DOCUMENT_TYPES: readonly ClinicalDocumentType[] = [
  "PRESCRIPTION",
  "MEDICAL_CERTIFICATE",
  "REFERRAL",
  "EXAM_REQUEST",
  "ULTRASOUND_REPORT",
];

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

export interface ClinicalDocumentSummary {
  readonly id: string;
  readonly encounterId: string;
  readonly patientId: string;
  readonly professionalId: string;
  readonly documentType: ClinicalDocumentType;
  readonly verificationCode: string;
  readonly releasedForReception: boolean;
  readonly pdfSha256: string | null;
  readonly issuedAt: Date;
  readonly revokedAt: Date | null;
  readonly revocationReason: string | null;
  readonly payload: PersistedDocumentPayload;
}

export interface ReceptionClinicalDocumentSummary {
  readonly id: string;
  readonly encounterId: string;
  readonly patientId: string;
  readonly documentType: ClinicalDocumentType;
  readonly title: string;
  readonly verificationCode: string;
  readonly issuedAt: Date;
  readonly releasedForReception: true;
  readonly professionalName: string;
}

export type ClinicalDocumentListItem =
  | ClinicalDocumentSummary
  | ReceptionClinicalDocumentSummary;

export type DownloadedClinicalDocumentPdf = IssuedDocumentPdf & {
  readonly fileName: string;
  readonly mimeType: "application/pdf";
  readonly verificationCode: string;
};

function resolveActorRole(actor: AuthActor): string {
  return actor.activeRole ?? actor.roles[0] ?? "UNKNOWN";
}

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
      return "medical_documents";
  }
}

function buildSafePdfFileName(
  documentType: ClinicalDocumentType,
  verificationCode: string,
): string {
  const slug = documentType.toLowerCase().replace(/[^a-z0-9_]/g, "");
  const code = verificationCode.replace(/[^A-Z0-9-]/g, "");
  return `clinica-chang-${slug}-${code}.pdf`;
}

/** Commits the ACCESS_DENIED audit in its own transaction, so it survives the error that follows. */
async function recordAccessDenied(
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

function parsePersistedPayload(raw: Record<string, unknown>): PersistedDocumentPayload {
  return persistedDocumentPayloadSchema.parse(raw);
}

/** The document as the scope's clinic sees it; another clinic's id is simply not found (404). */
async function findClinicalDocument(scope: TenantScope, documentId: string): Promise<ClinicalDocument> {
  const [document] = await scope.run((tx) =>
    tx.select().from(clinicalDocuments).where(eq(clinicalDocuments.id, documentId)).limit(1),
  );
  if (document === undefined) {
    throw new ClinicalDocumentNotFoundError(documentId);
  }
  return document;
}

/**
 * Lists clinical documents filtered by optional `patientId` and/or `encounterId`.
 *
 * RBAC:
 * - `DOCTOR` (active CRM): reads medical documents only (never `PSYCHOLOGY_DECLARATION`).
 * - `PSYCHOLOGIST` (active CRP): reads own `PSYCHOLOGY_DECLARATION` documents only.
 * - `SECRETARY` (non-clinical): reads ONLY non-psychology documents explicitly marked
 *   `releasedForReception: true` and not revoked, projecting ONLY safe metadata (never
 *   clinical `body` or `payload`).
 * - `ADMIN` (without clinical/secretary role): denied (403 + `ACCESS_DENIED` audit log).
 */
export async function listClinicalDocuments(
  scope: TenantScope,
  actor: AuthActor,
  filters: ListClinicalDocumentsFilter,
  clientMeta: RequestClientMetadata,
): Promise<readonly ClinicalDocumentListItem[]> {
  const parsedFilters = listClinicalDocumentsFilterSchema.parse(filters);

  const isDoctor = hasRole(actor, "DOCTOR") && hasActiveCouncil(actor, "CRM");
  const isPsychologist = hasRole(actor, "PSYCHOLOGIST") && hasActiveCouncil(actor, "CRP");
  const isSecretary = hasRole(actor, "SECRETARY");

  if (!isDoctor && !isPsychologist && !isSecretary) {
    await recordAccessDenied(
      scope,
      actor,
      "clinical_documents",
      null,
      parsedFilters.patientId ?? null,
      clientMeta,
      "Only authorized clinical professionals or reception staff may list clinical documents",
    );
    throw new AuthorizationError({
      actorId: actor.userId,
      resource: "medical_documents",
      action: "read",
      userMessagePtBr:
        "Acesso negado: apenas profissionais de saúde ou recepção autorizada podem listar documentos clínicos.",
    });
  }

  return scope.run(async (tx) => {
    // Reception listing: strictly non-psychology, releasedForReception=true, non-revoked, safe metadata only
    if (isSecretary && !isDoctor && !isPsychologist) {
      const receptionConditions: SQL[] = [
        inArray(clinicalDocuments.documentType, [...MEDICAL_DOCUMENT_TYPES]),
        ne(clinicalDocuments.documentType, "PSYCHOLOGY_DECLARATION"),
        isNull(clinicalDocuments.revokedAt),
      ];

      if (parsedFilters.patientId !== undefined) {
        receptionConditions.push(eq(clinicalDocuments.patientId, parsedFilters.patientId));
      }
      if (parsedFilters.encounterId !== undefined) {
        receptionConditions.push(eq(clinicalDocuments.encounterId, parsedFilters.encounterId));
      }

      const rows = await tx
        .select({
          id: clinicalDocuments.id,
          encounterId: clinicalDocuments.encounterId,
          patientId: clinicalDocuments.patientId,
          documentType: clinicalDocuments.documentType,
          verificationCode: clinicalDocuments.verificationCode,
          issuedAt: clinicalDocuments.issuedAt,
          payload: clinicalDocuments.payload,
          professionalName: users.fullName,
        })
        .from(clinicalDocuments)
        .innerJoin(professionals, eq(clinicalDocuments.professionalId, professionals.id))
        .innerJoin(users, eq(professionals.userId, users.id))
        .where(and(...receptionConditions))
        .orderBy(desc(clinicalDocuments.issuedAt));

      const releasedItems: ReceptionClinicalDocumentSummary[] = [];
      for (const row of rows) {
        const parsedPayload = parsePersistedPayload(row.payload);
        if (parsedPayload.releasedForReception !== true) {
          continue;
        }
        releasedItems.push({
          id: row.id,
          encounterId: row.encounterId,
          patientId: row.patientId,
          documentType: row.documentType,
          title: parsedPayload.title ?? resolveDocumentTitlePt(row.documentType, parsedPayload),
          verificationCode: row.verificationCode,
          issuedAt: row.issuedAt,
          releasedForReception: true,
          professionalName: row.professionalName,
        });
      }

      await recordAuditEvent(tx, {
        actorId: actor.userId,
        actorRole: resolveActorRole(actor),
        action: "DOCUMENT_LISTED",
        resourceType: "clinical_documents",
        resourceId: null,
        patientId: parsedFilters.patientId ?? null,
        ipAddress: clientMeta.ipAddress,
        userAgent: clientMeta.userAgent,
        metadata: {
          encounterId: parsedFilters.encounterId ?? null,
          receptionReleasedOnly: true,
          resultCount: releasedItems.length,
        },
      });

      return releasedItems;
    }

    const conditions: SQL[] = [];

    if (parsedFilters.patientId !== undefined) {
      conditions.push(eq(clinicalDocuments.patientId, parsedFilters.patientId));
    }
    if (parsedFilters.encounterId !== undefined) {
      conditions.push(eq(clinicalDocuments.encounterId, parsedFilters.encounterId));
    }

    if (isPsychologist && !isDoctor) {
      // Strict CFP/CRP isolation: psychologist sees ONLY their own psychology declarations
      if (actor.professionalId === null) {
        throw new AuthorizationError({
          actorId: actor.userId,
          resource: "psychology_documents",
          action: "read",
          userMessagePtBr: "Acesso restrito ao psicólogo responsável com registro CRP ativo.",
        });
      }
      conditions.push(eq(clinicalDocuments.documentType, "PSYCHOLOGY_DECLARATION"));
      conditions.push(eq(clinicalDocuments.professionalId, actor.professionalId));
    } else {
      // Physicians never see psychology declarations (CFP/CRP isolation)
      conditions.push(inArray(clinicalDocuments.documentType, [...MEDICAL_DOCUMENT_TYPES]));
      conditions.push(ne(clinicalDocuments.documentType, "PSYCHOLOGY_DECLARATION"));
    }

    const rows = await tx
      .select()
      .from(clinicalDocuments)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(clinicalDocuments.issuedAt));

    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      action: "DOCUMENT_LISTED",
      resourceType: "clinical_documents",
      resourceId: null,
      patientId: parsedFilters.patientId ?? null,
      ipAddress: clientMeta.ipAddress,
      userAgent: clientMeta.userAgent,
      metadata: {
        encounterId: parsedFilters.encounterId ?? null,
        resultCount: rows.length,
      },
    });

    return rows.map((row) => {
      const parsedPayload = parsePersistedPayload(row.payload);
      return {
        id: row.id,
        encounterId: row.encounterId,
        patientId: row.patientId,
        professionalId: row.professionalId,
        documentType: row.documentType,
        verificationCode: row.verificationCode,
        releasedForReception: parsedPayload.releasedForReception,
        pdfSha256: row.pdfSha256,
        issuedAt: row.issuedAt,
        revokedAt: row.revokedAt,
        revocationReason: row.revocationReason,
        payload: parsedPayload,
      };
    });
  });
}

/**
 * Issues a clinical document: renders its PDF once (deterministically), writes it to
 * the write-once `documentStore`, then inserts the document, its `ISSUED_PDF` file row
 * and the fail-closed `DOCUMENT_CREATED` audit event in one transaction.
 */
export async function createClinicalDocument(
  scope: TenantScope,
  actor: AuthActor,
  input: CreateClinicalDocumentInput,
  clientMeta: RequestClientMetadata,
  documentStore: ImmutableObjectStore,
): Promise<ClinicalDocument> {
  const parsed = createClinicalDocumentSchema.parse(input);
  const resource = resolveDocumentResource(parsed.documentType);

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
        parsed.patientId ?? null,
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
      parsed.patientId ?? null,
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

  const issuingProfessionalId = actor.professionalId;

  const validatedPayload = buildIssuedDocumentPayload(parsed);

  const { encounterRow, patient, professional } = await scope.run(async (tx) => {
    const [encounterRow] = await tx
      .select({ id: encounters.id, patientId: encounters.patientId })
      .from(encounters)
      .where(eq(encounters.id, parsed.encounterId))
      .limit(1);

    if (encounterRow === undefined) {
      throw new DocumentEncounterNotFoundError(parsed.encounterId);
    }

    if (parsed.patientId !== undefined && parsed.patientId !== encounterRow.patientId) {
      throw new DocumentPatientMismatchError();
    }

    const patient = await loadRenderPatient(tx, encounterRow.patientId);
    if (patient === undefined) {
      throw new DocumentEncounterNotFoundError(parsed.encounterId);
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
    return { encounterRow, patient, professional };
  });

  // Evaluate, render once and write once inside the transaction, then commit the rows.
  // If the transaction fails the stored object is an orphan, harmless because its key
  // holds the new UUIDv7.
  const clinicStore = scopeObjectStore(documentStore, scope.clinicId);
  const issue = scope.run(async (tx) => {
    const clinic = await getClinicBranding(tx);
    const prescription =
      parsed.documentType === "PRESCRIPTION"
        ? await approvePrescriptionIssuance(
            tx,
            encounterRow.patientId,
            prescriptionIssuanceRequestOf(validatedPayload, parsed.safetyOverride),
            { patientAddress: patientAddressFactsOf(patient), clinicPhone: clinic.phone },
          )
        : null;
    const payload =
      prescription === null ? validatedPayload : withApprovedPrescription(validatedPayload, prescription);
    const documentId = generateUuidV7();
    const verificationCode = await generateVerificationCode(tx);
    const issuedAt = new Date();
    const pdfBytes = await renderClinicalDocumentPdfBytes({
      documentType: parsed.documentType,
      verificationCode,
      issuedAt,
      clinic,
      patient,
      professional,
      payload,
    });
    const issuedFile = await storeDocumentPdf(clinicStore, documentId, "ISSUED_PDF", pdfBytes);
    const pdfSha256 = issuedFile.sha256;

    const [created] = await tx
      .insert(clinicalDocuments)
      .values({
        id: documentId,
        encounterId: encounterRow.id,
        patientId: encounterRow.patientId,
        professionalId: issuingProfessionalId,
        documentType: parsed.documentType,
        payload,
        verificationCode,
        pdfSha256,
        issuedAt,
      })
      .returning();

    if (created === undefined) {
      throw new Error("Clinical document insert returned no row");
    }

    await insertDocumentFileRow(tx, issuedFile);

    let createdExamOrdersCount = 0;
    if (
      parsed.documentType === "EXAM_REQUEST" &&
      validatedPayload.exams !== undefined &&
      validatedPayload.exams.length > 0
    ) {
      const trimmedIndication = validatedPayload.body.trim();
      const clinicalIndication = trimmedIndication.length > 0 ? trimmedIndication : null;

      await tx.insert(examOrders).values(
        validatedPayload.exams.map((examName) => ({
          id: generateUuidV7(),
          patientId: encounterRow.patientId,
          encounterId: encounterRow.id,
          sourceDocumentId: created.id,
          requestedByProfessionalId: issuingProfessionalId,
          examName: examName.trim(),
          clinicalIndication,
          status: "PENDING" as const,
        })),
      );
      createdExamOrdersCount = validatedPayload.exams.length;
    }

    const auditBase = {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      resourceType: resource,
      resourceId: created.id,
      patientId: created.patientId,
      ipAddress: clientMeta.ipAddress,
      userAgent: clientMeta.userAgent,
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
      },
    });
    if (prescription !== null && prescription.overriddenAlerts.length > 0) {
      await recordAuditEvent(tx, {
        ...auditBase,
        action: "PRESCRIPTION_SAFETY_OVERRIDDEN",
        metadata: prescriptionSafetyOverrideAuditMetadata(prescription.overriddenAlerts),
      });
    }

    return created;
  });

  try {
    return await issue;
  } catch (error: unknown) {
    // The refusal rolled the transaction back; the blocked attempt is still audited.
    const blocked =
      error instanceof PrescriptionIssuanceRejectedError
        ? controlledPrescriptionBlockedAuditMetadata(error, encounterRow.id)
        : null;
    if (blocked !== null) {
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
 * - Medical documents: issuing professional (`DOCTOR`/`PSYCHOLOGIST` matching
 *   `professionalId`) or any `DOCTOR` with active CRM.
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
    existing.documentType === "PSYCHOLOGY_DECLARATION"
      ? isPsychologist && isOwner
      : isDoctor || (isPsychologist && isOwner);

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
          : "Acesso negado: apenas o profissional emissor ou um médico habilitado pode anular este documento.",
    });
  }

  if (existing.revokedAt !== null) {
    throw new DocumentRevokedError(existing.id);
  }

  return scope.run(async (tx) => {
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

    const cascadeMetadata = await cascadeDocumentRevocation(tx, revoked, now);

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
