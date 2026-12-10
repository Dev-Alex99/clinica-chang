import { and, asc, eq, inArray, notExists } from "drizzle-orm";
import { clinicalDocumentFiles, clinicalDocuments } from "@/db/schema";
import type { ClinicalDocument } from "@/db/schema";
import type { TenantScope } from "@/db/tenant-scope";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import { getClinicBranding } from "@/lib/clinic/clinic-branding";
import { scopeObjectStore } from "@/lib/storage/clinic-object-store";
import type { ClinicObjectStore } from "@/lib/storage/clinic-object-store";
import type { ImmutableObjectStore } from "@/lib/storage/object-store";
import { ObjectAlreadyExistsError } from "@/lib/storage/object-store";
import { loadRenderPatient, loadRenderProfessional } from "./document-render-context";
import { persistedDocumentPayloadSchema, resolveDocumentResource } from "./document-service";
import {
  describeDocumentFile,
  DOCUMENT_PDF_CONTENT_TYPE,
  insertDocumentFileRow,
  storeDocumentPdf,
} from "./issued-document-pdf";
import type { StoredDocumentFile } from "./issued-document-pdf";
import { renderClinicalDocumentPdfBytes } from "./pdf-renderer";

/** Restricts a run to some documents, e.g. to retry the ones a previous run reported. */
export interface DocumentPdfBackfillFilter {
  readonly documentIds?: readonly string[];
}

export interface DocumentPdfBackfillResult {
  readonly backfilled: readonly string[];
  readonly failed: readonly { readonly documentId: string; readonly errorName: string }[];
}

/** The write-once key already holds other bytes than the PDF rendered now. */
export class StoredObjectMismatchError extends Error {
  constructor() {
    super("The stored object differs from the rendered PDF");
    this.name = "StoredObjectMismatchError";
  }
}

function sameBytes(left: Uint8Array, right: Uint8Array): boolean {
  return Buffer.from(left.buffer, left.byteOffset, left.byteLength).equals(
    Buffer.from(right.buffer, right.byteOffset, right.byteLength),
  );
}

/**
 * Stores the object, or adopts the one a previous interrupted run already wrote
 * (the store is write-once, so a retry can never replace it). The render is
 * deterministic, so the existing object is adopted only when it is byte for byte
 * the PDF rendered now; anything else is reported and gets no file row.
 */
async function storeOrAdopt(
  store: ClinicObjectStore,
  documentId: string,
  bytes: Uint8Array,
): Promise<StoredDocumentFile> {
  try {
    return await storeDocumentPdf(store, documentId, "LEGACY_REGENERATED_PDF", bytes);
  } catch (error: unknown) {
    if (!(error instanceof ObjectAlreadyExistsError)) {
      throw error;
    }
    const existing = await store.get(error.key);
    if (!sameBytes(existing, bytes)) {
      throw new StoredObjectMismatchError();
    }
    return describeDocumentFile(store, documentId, "LEGACY_REGENERATED_PDF", existing);
  }
}

async function backfillOne(
  scope: TenantScope,
  store: ClinicObjectStore,
  document: ClinicalDocument,
): Promise<boolean> {
  // Legacy documents were never stored, so this render uses today's clinic and
  // patient data: it is archived as LEGACY_REGENERATED_PDF, never as ISSUED_PDF.
  const renderInput = await scope.run(async (tx) => {
    const patient = await loadRenderPatient(tx, document.patientId);
    const professional = await loadRenderProfessional(tx, document.professionalId);
    if (patient === undefined || professional === undefined) {
      throw new Error("Document parties not found");
    }
    return {
      documentType: document.documentType,
      verificationCode: document.verificationCode,
      issuedAt: document.issuedAt,
      clinic: await getClinicBranding(tx),
      patient,
      professional,
      payload: persistedDocumentPayloadSchema.parse(document.payload),
    };
  });
  const bytes = await renderClinicalDocumentPdfBytes(renderInput);
  const file = await storeOrAdopt(store, document.id, bytes);

  return scope.run(async (tx) => {
    const [alreadyStored] = await tx
      .select({ id: clinicalDocumentFiles.id })
      .from(clinicalDocumentFiles)
      .where(eq(clinicalDocumentFiles.documentId, document.id))
      .limit(1);
    if (alreadyStored !== undefined) {
      return false;
    }

    await insertDocumentFileRow(tx, file);
    await recordAuditEvent(tx, {
      actorId: null,
      actorRole: "SYSTEM",
      action: "DOCUMENT_PDF_BACKFILLED",
      resourceType: resolveDocumentResource(document.documentType),
      resourceId: document.id,
      patientId: document.patientId,
      metadata: {
        fileId: file.id,
        fileKind: file.kind,
        sha256: file.sha256,
        issuedPdfSha256: document.pdfSha256,
        contentType: DOCUMENT_PDF_CONTENT_TYPE,
      },
    });
    return true;
  });
}

/**
 * Idempotent backfill, for one clinic, of the documents issued before PDFs were
 * stored: renders each one once and archives it as `LEGACY_REGENERATED_PDF`
 * (under the clinic's key prefix) with a `DOCUMENT_PDF_BACKFILLED` audit event.
 * Documents with any stored file are skipped, and one failing document does not
 * stop the others.
 */
export async function backfillMissingDocumentPdfs(
  scope: TenantScope,
  store: ImmutableObjectStore,
  filter: DocumentPdfBackfillFilter = {},
): Promise<DocumentPdfBackfillResult> {
  if (filter.documentIds?.length === 0) {
    return { backfilled: [], failed: [] };
  }
  const pending = await scope.run((tx) =>
    tx
      .select()
      .from(clinicalDocuments)
      .where(
        and(
          notExists(
            tx
              .select({ id: clinicalDocumentFiles.id })
              .from(clinicalDocumentFiles)
              .where(eq(clinicalDocumentFiles.documentId, clinicalDocuments.id)),
          ),
          filter.documentIds === undefined
            ? undefined
            : inArray(clinicalDocuments.id, [...filter.documentIds]),
        ),
      )
      .orderBy(asc(clinicalDocuments.issuedAt)),
  );

  const clinicStore = scopeObjectStore(store, scope.clinicId);
  const backfilled: string[] = [];
  const failed: { documentId: string; errorName: string }[] = [];
  for (const document of pending) {
    try {
      if (await backfillOne(scope, clinicStore, document)) {
        backfilled.push(document.id);
      }
    } catch (error: unknown) {
      failed.push({
        documentId: document.id,
        errorName: error instanceof Error ? error.name : "UnknownError",
      });
    }
  }

  return { backfilled, failed };
}
