import { examOrders } from "@/db/schema";
import type { ClinicalDocument } from "@/db/schema";
import type { TenantTx } from "@/db/tenant-scope";
import { generateUuidV7 } from "@/db/uuid";
import type { PersistedDocumentPayload } from "./document-schemas";
import { syncPrescribedMedications } from "./prescription-medication-sync";
import type { PrescriptionMedicationSyncContext } from "./prescription-medication-sync";

/** Counts merged into the `DOCUMENT_CREATED` audit metadata. */
export type DocumentIssuanceCascadeMetadata = { readonly createdExamOrdersCount?: number };

/**
 * Applies the side effects of issuing a clinical document inside the caller's transaction, so any
 * failure rolls the issuance back:
 * - an `EXAM_REQUEST` creates one `PENDING` exam order per requested exam;
 * - a `PRESCRIPTION` adds its opted-in items to the patient's medications in use (spec 03, D9).
 */
export async function cascadeDocumentIssuance(
  tx: TenantTx,
  document: ClinicalDocument,
  payload: PersistedDocumentPayload,
  actor: PrescriptionMedicationSyncContext["actor"],
): Promise<DocumentIssuanceCascadeMetadata> {
  if (document.documentType === "PRESCRIPTION") {
    await syncPrescribedMedications(
      tx,
      {
        documentId: document.id,
        patientId: document.patientId,
        professionalId: document.professionalId,
        issuedAt: document.issuedAt,
        actor,
      },
      payload.items ?? [],
    );
    return {};
  }

  if (document.documentType !== "EXAM_REQUEST" || payload.exams === undefined || payload.exams.length === 0) {
    return {};
  }
  const trimmedIndication = payload.body.trim();
  const clinicalIndication = trimmedIndication.length > 0 ? trimmedIndication : null;
  await tx.insert(examOrders).values(
    payload.exams.map((examName) => ({
      id: generateUuidV7(),
      patientId: document.patientId,
      encounterId: document.encounterId,
      sourceDocumentId: document.id,
      requestedByProfessionalId: document.professionalId,
      examName: examName.trim(),
      clinicalIndication,
      status: "PENDING" as const,
    })),
  );
  return { createdExamOrdersCount: payload.exams.length };
}
