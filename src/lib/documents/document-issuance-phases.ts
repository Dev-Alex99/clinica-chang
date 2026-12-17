import { isDeepStrictEqual } from "node:util";
import { clinicalDocuments } from "@/db/schema";
import type { ClinicalDocument } from "@/db/schema";
import type { ClinicalDocumentType } from "@/db/schema/enums";
import type { TenantScope, TenantTx } from "@/db/tenant-scope";
import { generateUuidV7 } from "@/db/uuid";
import type { ClinicBranding } from "@/lib/clinic/clinic-branding";
import type { PdfReportImage } from "@/lib/clinical/report-images/report-images-pdf-source";
import type { ClinicObjectStore } from "@/lib/storage/clinic-object-store";
import { DocumentInputChangedError } from "./document-errors";
import type { IssuanceContext } from "./document-issuer";
import {
  findIssuedRequest,
  lockIssuanceRequest,
  recordIssuedRequest,
} from "./document-issuance-requests";
import type { IssuanceRequestIdentity } from "./document-issuance-requests";
import type { PersistedDocumentPayload } from "./document-schemas";
import { insertDocumentFileRow, storeDocumentPdf } from "./issued-document-pdf";
import { renderClinicalDocumentPdfBytes } from "./pdf-renderer";
import { generateVerificationCode } from "./verification-code";

/** One document an issuance prints, as decided from the data it read. */
export interface DocumentToIssue {
  readonly documentType: ClinicalDocumentType;
  readonly payload: PersistedDocumentPayload;
  /** A laudo's chosen images, embedded in its PDF (spec 04, D8). */
  readonly reportImages?: readonly PdfReportImage[] | undefined;
}

/** What an issuance prints: the clinic's letterhead and each document, in print order. */
export interface IssuancePlan<Document extends DocumentToIssue> {
  readonly clinic: ClinicBranding;
  readonly documents: readonly Document[];
}

export interface IssuedDocument<Document extends DocumentToIssue> {
  readonly document: Document;
  readonly created: ClinicalDocument;
  readonly pdfSha256: string;
}

export interface DocumentIssuanceSteps<Document extends DocumentToIssue> {
  /** Takes the issuance's row locks and opens the chart (`openDocumentIssuance`). */
  readonly open: (tx: TenantTx) => Promise<IssuanceContext>;
  /** The request's idempotency identity, or `null` without a key. */
  readonly request: (context: IssuanceContext) => IssuanceRequestIdentity | null;
  /**
   * Reads and decides what to print, writing nothing. It runs in both transactions and must give
   * an equal plan when nothing it reads changed; a refusal (safety alert, controlled form) throws.
   */
  readonly plan: (tx: TenantTx, context: IssuanceContext) => Promise<IssuancePlan<Document>>;
  /** Writes what follows the inserted documents (cascade, audit), in the committing transaction. */
  readonly record: (
    tx: TenantTx,
    context: IssuanceContext,
    issued: readonly IssuedDocument<Document>[],
  ) => Promise<void>;
}

interface RenderedDocument<Document extends DocumentToIssue> {
  readonly document: Document;
  readonly documentId: string;
  readonly verificationCode: string;
  readonly issuedAt: Date;
  readonly file: Awaited<ReturnType<typeof storeDocumentPdf>>;
}

/** Everything a PDF prints: if any of it differs at the write, the PDF is no longer true. */
function printedInputs(context: IssuanceContext, plan: IssuancePlan<DocumentToIssue>) {
  const { issuingProfessionalId, encounterRow, patient, professional } = context;
  return { issuingProfessionalId, encounterRow, patient, professional, plan };
}

/** Under the key's lock: what an earlier request with this key issued, or `null`. */
async function replayOf(
  tx: TenantTx,
  request: IssuanceRequestIdentity | null,
): Promise<readonly ClinicalDocument[] | null> {
  if (request === null) {
    return null;
  }
  await lockIssuanceRequest(tx, request.idempotencyKey);
  return findIssuedRequest(tx, request);
}

/**
 * Issues documents without holding a transaction while their PDFs render (ticket 04). A render is
 * CPU-bound and can take seconds for a laudo with images; inside a transaction it held a pooled
 * connection, the key's advisory lock and the encounter's `FOR SHARE` the whole time.
 *
 * 1. A short transaction opens the issuance, answers a repeated key with what it issued, plans the
 *    documents and draws their verification codes.
 * 2. With no transaction, each PDF is rendered and written to the write-once store.
 * 3. A short transaction takes the same locks again, answers a key that another request issued
 *    meanwhile, plans again and refuses (409) if anything printed changed. Then it inserts each
 *    document and its file row, runs `record` (cascade and audit) and records the key, atomically.
 *
 * A PDF whose rows never commit is a harmless orphan: its key holds the document's new UUIDv7.
 */
export async function issueDocumentsWithPdfs<Document extends DocumentToIssue>(
  scope: TenantScope,
  clinicStore: ClinicObjectStore,
  steps: DocumentIssuanceSteps<Document>,
): Promise<readonly ClinicalDocument[]> {
  const prepared = await scope.run(async (tx) => {
    const context = await steps.open(tx);
    const replay = await replayOf(tx, steps.request(context));
    if (replay !== null) {
      return { replay } as const;
    }
    const plan = await steps.plan(tx, context);
    const verificationCodes: string[] = [];
    for (const _document of plan.documents) {
      verificationCodes.push(await generateVerificationCode(tx));
    }
    return { context, plan, verificationCodes } as const;
  });
  if ("replay" in prepared) {
    return prepared.replay;
  }

  const { context, plan, verificationCodes } = prepared;
  const rendered: RenderedDocument<Document>[] = [];
  for (const [index, document] of plan.documents.entries()) {
    const documentId = generateUuidV7();
    const verificationCode = verificationCodes[index];
    if (verificationCode === undefined) {
      throw new Error("Each planned document has a verification code");
    }
    const issuedAt = new Date();
    const pdfBytes = await renderClinicalDocumentPdfBytes({
      documentType: document.documentType,
      verificationCode,
      issuedAt,
      clinic: plan.clinic,
      patient: context.patient,
      professional: context.professional,
      payload: document.payload,
      reportImages: document.reportImages,
    });
    const file = await storeDocumentPdf(clinicStore, documentId, "ISSUED_PDF", pdfBytes);
    rendered.push({ document, documentId, verificationCode, issuedAt, file });
  }

  return scope.run(async (tx) => {
    const current = await steps.open(tx);
    const request = steps.request(current);
    const replay = await replayOf(tx, request);
    if (replay !== null) {
      return replay;
    }
    const currentPlan = await steps.plan(tx, current);
    if (!isDeepStrictEqual(printedInputs(current, currentPlan), printedInputs(context, plan))) {
      throw new DocumentInputChangedError();
    }
    const issued: IssuedDocument<Document>[] = [];
    for (const { document, documentId, verificationCode, issuedAt, file } of rendered) {
      const [created] = await tx
        .insert(clinicalDocuments)
        .values({
          id: documentId,
          encounterId: current.encounterRow.id,
          patientId: current.encounterRow.patientId,
          professionalId: current.issuingProfessionalId,
          documentType: document.documentType,
          payload: document.payload,
          verificationCode,
          pdfSha256: file.sha256,
          issuedAt,
        })
        .returning();
      if (created === undefined) {
        throw new Error("Clinical document insert returned no row");
      }
      await insertDocumentFileRow(tx, file);
      issued.push({ document, created, pdfSha256: file.sha256 });
    }
    await steps.record(tx, current, issued);
    const created = issued.map((entry) => entry.created);
    if (request !== null) {
      await recordIssuedRequest(
        tx,
        request,
        created.map((document) => document.id),
      );
    }
    return created;
  });
}
