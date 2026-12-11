import { and, eq, inArray, isNull } from "drizzle-orm";
import { documentShareLinks, examOrders } from "@/db/schema";
import type { ClinicalDocument } from "@/db/schema";
import type { TenantTx } from "@/db/tenant-scope";
import type { PatientChart } from "@/lib/clinical/chart-access";
import { chartOfDocument } from "./document-issuance-cascade";
import { deactivateMedicationsCreatedByPrescription } from "./prescription-medication-sync";

/** Exam order statuses that carry a result and therefore survive revocation. */
const RESULT_BEARING_EXAM_ORDER_STATUSES = ["RESULT_RECEIVED", "REVIEWED"] as const;

/** Counts merged into the `DOCUMENT_REVOKED` audit metadata. */
export type DocumentRevocationCascadeMetadata =
  | { readonly revokedShareLinksCount: number }
  | { readonly revokedShareLinksCount: number; readonly deactivatedMedicationsCount: number }
  | {
      readonly revokedShareLinksCount: number;
      readonly cancelledExamOrdersCount: number;
      readonly retainedExamOrdersCount: number;
    };

/**
 * Applies the side effects of revoking a clinical document inside the caller's
 * transaction, so any failure rolls the whole revocation back:
 * - every active `document_share_links` row of the document is revoked;
 * - for an `EXAM_REQUEST`, the `exam_orders` it created that are still
 *   `PENDING` become `CANCELLED`, while orders that already carry a result
 *   (`RESULT_RECEIVED`/`REVIEWED`) are retained;
 * - for a `PRESCRIPTION`, the medications in use it created and nobody changed
 *   afterwards are deactivated (spec 03, D9), through the open chart of its patient (ticket 20).
 */
export async function cascadeDocumentRevocation(
  tx: TenantTx,
  chart: PatientChart | null,
  document: ClinicalDocument,
  revokedAt: Date,
): Promise<DocumentRevocationCascadeMetadata> {
  const revokedShareLinks = await tx
    .update(documentShareLinks)
    .set({ revokedAt })
    .where(
      and(eq(documentShareLinks.documentId, document.id), isNull(documentShareLinks.revokedAt)),
    )
    .returning({ id: documentShareLinks.id });

  if (document.documentType === "PRESCRIPTION") {
    return {
      revokedShareLinksCount: revokedShareLinks.length,
      deactivatedMedicationsCount: await deactivateMedicationsCreatedByPrescription(
        tx,
        chartOfDocument(chart, document),
        document.id,
        revokedAt,
      ),
    };
  }

  if (document.documentType !== "EXAM_REQUEST") {
    return { revokedShareLinksCount: revokedShareLinks.length };
  }

  const cancelledExamOrders = await tx
    .update(examOrders)
    .set({ status: "CANCELLED", updatedAt: revokedAt })
    .where(and(eq(examOrders.sourceDocumentId, document.id), eq(examOrders.status, "PENDING")))
    .returning({ id: examOrders.id });

  const retainedExamOrders = await tx
    .select({ id: examOrders.id })
    .from(examOrders)
    .where(
      and(
        eq(examOrders.sourceDocumentId, document.id),
        inArray(examOrders.status, [...RESULT_BEARING_EXAM_ORDER_STATUSES]),
      ),
    );

  return {
    revokedShareLinksCount: revokedShareLinks.length,
    cancelledExamOrdersCount: cancelledExamOrders.length,
    retainedExamOrdersCount: retainedExamOrders.length,
  };
}
