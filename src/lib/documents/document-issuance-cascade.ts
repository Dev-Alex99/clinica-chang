import { examOrders } from "@/db/schema";
import type { ClinicalDocument } from "@/db/schema";
import type { TenantTx } from "@/db/tenant-scope";
import { generateUuidV7 } from "@/db/uuid";
import type { PatientChart } from "@/lib/clinical/chart-access";
import type { PersistedDocumentPayload } from "./document-schemas";
import { syncPrescribedMedications } from "./prescription-medication-sync";
import type { PrescriptionMedicationSyncContext } from "./prescription-medication-sync";

/** The open chart of the document's own patient; a medical cascade never runs without it. */
export function chartOfDocument(
  chart: PatientChart | null,
  document: Pick<ClinicalDocument, "patientId">,
): PatientChart {
  if (chart === null || chart.patientId !== document.patientId) {
    throw new Error("A medical document cascades through the chart of its own patient");
  }
  return chart;
}

/** Counts merged into the `DOCUMENT_CREATED` audit metadata. */
export type DocumentIssuanceCascadeMetadata = { readonly createdExamOrdersCount?: number };

/**
 * Applies the side effects of issuing a clinical document inside the caller's transaction, so any
 * failure rolls the issuance back:
 * - an `EXAM_REQUEST` creates one `PENDING` exam order per requested exam;
 * - a `PRESCRIPTION` adds its opted-in items to the patient's medications in use (spec 03, D9).
 * Both write the patient's chart, so they go through its open {@link PatientChart} (ticket 20);
 * `chart` is `null` only for a psychology declaration, which cascades nothing.
 */
export async function cascadeDocumentIssuance(
  tx: TenantTx,
  chart: PatientChart | null,
  document: ClinicalDocument,
  payload: PersistedDocumentPayload,
  actor: PrescriptionMedicationSyncContext["actor"],
): Promise<DocumentIssuanceCascadeMetadata> {
  if (document.documentType === "PRESCRIPTION") {
    await syncPrescribedMedications(
      tx,
      {
        documentId: document.id,
        chart: chartOfDocument(chart, document),
        professionalId: document.professionalId,
        issuedAt: document.issuedAt,
        actor,
      },
      payload.items ?? [],
    );
    return {};
  }

  if (
    document.documentType !== "EXAM_REQUEST" ||
    payload.exams === undefined ||
    payload.exams.length === 0
  ) {
    return {};
  }
  const { patientId } = chartOfDocument(chart, document);
  const trimmedIndication = payload.body.trim();
  const clinicalIndication = trimmedIndication.length > 0 ? trimmedIndication : null;
  await tx.insert(examOrders).values(
    payload.exams.map((examName) => ({
      id: generateUuidV7(),
      patientId,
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
