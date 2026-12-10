import { createHash } from "node:crypto";
import { asc, eq } from "drizzle-orm";
import { clinicalDocumentFiles } from "@/db/schema";
import type { ClinicalDocumentFile } from "@/db/schema";
import type { DocumentFileKind } from "@/db/schema/enums";
import { generateUuidV7 } from "@/db/uuid";
import type { AuditResourceType } from "@/lib/audit/audit-resource-types";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import type { DbOrTx } from "@/lib/audit/audit-service";
import type { ClinicObjectStore } from "@/lib/storage/clinic-object-store";
import { ObjectKeyOutOfScopeError } from "@/lib/storage/clinic-object-store";
import { ObjectNotFoundError } from "@/lib/storage/object-store";

export const DOCUMENT_PDF_CONTENT_TYPE = "application/pdf";

const FILE_NAME_BY_KIND: Readonly<Record<DocumentFileKind, string>> = {
  ISSUED_PDF: "issued.pdf",
  LEGACY_REGENERATED_PDF: "legacy-regenerated.pdf",
};

/** Preference when a document has several files (spec 05 will put `PADES_SIGNED` first). */
const SERVE_ORDER: readonly DocumentFileKind[] = ["ISSUED_PDF", "LEGACY_REGENERATED_PDF"];

export class DocumentPdfIntegrityError extends Error {
  public readonly statusCode = 500 as const;
  public readonly code = "DOCUMENT_PDF_INTEGRITY_FAILED" as const;
  public readonly userMessagePtBr = "Falha de integridade do documento. Contate o administrador.";

  constructor(documentId: string) {
    super(`Stored PDF of clinical document ${documentId} failed its integrity check`);
    this.name = "DocumentPdfIntegrityError";
  }
}

export class DocumentPdfNotStoredError extends Error {
  public readonly statusCode = 409 as const;
  public readonly code = "DOCUMENT_PDF_NOT_STORED" as const;
  public readonly userMessagePtBr =
    "O PDF deste documento ainda não foi arquivado. Contate o administrador.";

  constructor(documentId: string) {
    super(`Clinical document ${documentId} has no stored PDF`);
    this.name = "DocumentPdfNotStoredError";
  }
}

export function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/**
 * Opaque, PHI-free path of a document file; the clinic store puts it under
 * `clinics/<clinicId>/`. The UUIDv7 `documentId` keeps it unique, so an object
 * orphaned by a failed transaction never collides.
 */
export function documentFilePath(documentId: string, kind: DocumentFileKind): string {
  return `documents/${documentId}/${FILE_NAME_BY_KIND[kind]}`;
}

export interface StoredDocumentFile {
  readonly id: string;
  readonly documentId: string;
  readonly kind: DocumentFileKind;
  readonly storageBucket: string;
  readonly storageKey: string;
  readonly sha256: string;
  readonly byteSize: number;
}

/** Describes the `clinical_document_files` row for bytes stored under the kind's key. */
export function describeDocumentFile(
  store: ClinicObjectStore,
  documentId: string,
  kind: DocumentFileKind,
  bytes: Uint8Array,
): StoredDocumentFile {
  return {
    id: generateUuidV7(),
    documentId,
    kind,
    storageBucket: store.bucketName,
    storageKey: store.keyFor(documentFilePath(documentId, kind)),
    sha256: sha256Hex(bytes),
    byteSize: bytes.byteLength,
  };
}

/** Writes rendered bytes to the write-once store and describes the row to insert. */
export async function storeDocumentPdf(
  store: ClinicObjectStore,
  documentId: string,
  kind: DocumentFileKind,
  bytes: Uint8Array,
): Promise<StoredDocumentFile> {
  const file = describeDocumentFile(store, documentId, kind, bytes);
  await store.putImmutable(file.storageKey, bytes, DOCUMENT_PDF_CONTENT_TYPE);
  return file;
}

export async function insertDocumentFileRow(tx: DbOrTx, file: StoredDocumentFile): Promise<void> {
  await tx.insert(clinicalDocumentFiles).values(file);
}

/**
 * Bytes served for a document. A legacy regeneration was rendered after the
 * fact from current data, so it can never match the hash recorded at issue.
 */
export type IssuedDocumentPdf =
  | {
      readonly fileKind: "ISSUED_PDF";
      readonly matchesIssuedHash: true;
      readonly bytes: Uint8Array;
      readonly sha256: string;
    }
  | {
      readonly fileKind: "LEGACY_REGENERATED_PDF";
      readonly matchesIssuedHash: false;
      readonly bytes: Uint8Array;
      readonly sha256: string;
    };

export interface IssuedDocumentRef {
  readonly id: string;
  readonly patientId: string;
  readonly pdfSha256: string | null;
}

export interface DocumentPdfReadAudit {
  readonly actorId: string | null;
  readonly actorRole: string;
  readonly resourceType: AuditResourceType;
  readonly ipAddress: string | null;
  readonly userAgent: string | null;
}

type IntegrityCheck =
  | { readonly ok: true; readonly bytes: Uint8Array }
  | { readonly ok: false; readonly reason: string };

async function readAndVerify(
  store: ClinicObjectStore,
  document: IssuedDocumentRef,
  file: ClinicalDocumentFile,
): Promise<IntegrityCheck> {
  let bytes: Uint8Array;
  try {
    bytes = await store.get(file.storageKey);
  } catch (error: unknown) {
    if (error instanceof ObjectNotFoundError) {
      return { ok: false, reason: "OBJECT_MISSING" };
    }
    // The row names another clinic's object: never served, reported like tampering.
    if (error instanceof ObjectKeyOutOfScopeError) {
      return { ok: false, reason: "OBJECT_OUT_OF_SCOPE" };
    }
    throw error;
  }
  if (bytes.byteLength !== file.byteSize || sha256Hex(bytes) !== file.sha256) {
    return { ok: false, reason: "HASH_MISMATCH" };
  }
  if (file.kind === "ISSUED_PDF" && file.sha256 !== document.pdfSha256) {
    return { ok: false, reason: "ISSUED_HASH_MISMATCH" };
  }
  return { ok: true, bytes };
}

/**
 * The single read path for every download of an issued document (authenticated
 * and shared link). Never renders: it serves the stored bytes after re-hashing
 * them. On a mismatch it writes `DOCUMENT_PDF_INTEGRITY_FAILED` through `dbOrTx`
 * and throws, so a caller inside a transaction must commit before rethrowing.
 */
export async function getIssuedDocumentPdf(
  dbOrTx: DbOrTx,
  store: ClinicObjectStore,
  document: IssuedDocumentRef,
  audit: DocumentPdfReadAudit,
): Promise<IssuedDocumentPdf> {
  const files = await dbOrTx
    .select()
    .from(clinicalDocumentFiles)
    .where(eq(clinicalDocumentFiles.documentId, document.id))
    .orderBy(asc(clinicalDocumentFiles.createdAt));

  const file = SERVE_ORDER.map((kind) => files.find((row) => row.kind === kind)).find(
    (row) => row !== undefined,
  );
  if (file === undefined) {
    throw new DocumentPdfNotStoredError(document.id);
  }

  const check = await readAndVerify(store, document, file);
  if (!check.ok) {
    await recordAuditEvent(dbOrTx, {
      ...audit,
      action: "DOCUMENT_PDF_INTEGRITY_FAILED",
      resourceId: document.id,
      patientId: document.patientId,
      metadata: {
        fileId: file.id,
        fileKind: file.kind,
        expectedSha256: file.sha256,
        reason: check.reason,
      },
    });
    throw new DocumentPdfIntegrityError(document.id);
  }

  return file.kind === "ISSUED_PDF"
    ? { fileKind: file.kind, matchesIssuedHash: true, bytes: check.bytes, sha256: file.sha256 }
    : { fileKind: file.kind, matchesIssuedHash: false, bytes: check.bytes, sha256: file.sha256 };
}
