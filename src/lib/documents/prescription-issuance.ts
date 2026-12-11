import { and, eq } from "drizzle-orm";
import { patientAllergies } from "@/db/schema";
import type { TenantTx } from "@/db/tenant-scope";
import { loadPendingAllergyReports } from "@/lib/clinical/allergy-report-service";
import type { PatientChart } from "@/lib/clinical/chart-access";
import { selectCurrentMedications } from "@/lib/clinical/current-medications";
import type { RenderPatient } from "./document-render-context";
import type { PersistedDocumentPayload } from "./document-schemas";
import {
  decidePrescriptionIssuance,
  PrescriptionIssuanceRejectedError,
  PrescriptionSafetyAckRequiredError,
} from "./prescription-issuance-policy";
import type {
  ClassifiedPrescriptionItem,
  OverriddenAlert,
  PatientAddressFacts,
  PatientSafetyFacts,
  PrescriptionCategory,
  PrescriptionIssuanceRequest,
  PrescriptionSafetyOverride,
  PrescriptionSafetyReview,
} from "./prescription-issuance-policy";
import { durationText, routeText } from "./prescription-posology";

export interface ApprovedPrescriptionIssuance {
  readonly category: PrescriptionCategory;
  readonly classifiedItems: readonly ClassifiedPrescriptionItem[];
  readonly safetyReview: PrescriptionSafetyReview;
  readonly overriddenAlerts: readonly OverriddenAlert[];
}

/** Issuance facts that come from the render context rather than the patient's clinical lists. */
export interface PrescriptionIssuerContext {
  readonly patientAddress: PatientAddressFacts;
  readonly clinicPhone: string | null | undefined;
}

/** The policy's view of a prescription payload as the client sent it. */
export function prescriptionIssuanceRequestOf(
  payload: PersistedDocumentPayload,
  safetyOverride: PrescriptionSafetyOverride | undefined,
): PrescriptionIssuanceRequest {
  return {
    items: (payload.items ?? []).map((item) => ({
      medication: item.medication,
      catalogId: item.catalogId,
      quantity: item.quantity,
      // The policy reads the details as printed: "30 dias", "Uso contínuo", "Via oral".
      duration: item.duration === undefined ? undefined : durationText(item.duration),
      dosage: item.dosage,
      pharmaceuticalForm: item.pharmaceuticalForm,
      route: item.route === undefined ? undefined : routeText(item.route),
      frequency: item.frequency,
      instructions: item.instructions,
    })),
    body: payload.body,
    requestedCategory: payload.prescriptionCategory,
    safetyOverride,
  };
}

export function patientAddressFactsOf(patient: RenderPatient): PatientAddressFacts {
  return {
    street: patient.addressStreet,
    number: patient.addressNumber,
    neighborhood: patient.addressNeighborhood,
    city: patient.addressCity,
    uf: patient.addressUf,
  };
}

/**
 * The payload as issued: the derived category, and on every item the catalog id the
 * server honoured plus the classification snapshot, so history never follows the catalog.
 */
export function withApprovedPrescription(
  payload: PersistedDocumentPayload,
  approved: ApprovedPrescriptionIssuance,
): PersistedDocumentPayload {
  const items = payload.items?.map((item, index) => {
    const { catalogId: _requestedCatalogId, ...rest } = item;
    const classified = approved.classifiedItems[index];
    const catalogId = classified?.catalogId ?? null;
    return {
      ...rest,
      ...(catalogId !== null ? { catalogId } : {}),
      controlled: classified?.controlled ?? null,
    };
  });
  return {
    ...payload,
    prescriptionCategory: approved.category,
    ...(items !== undefined ? { items } : {}),
    safetyReview: approved.safetyReview,
  };
}

/** The safety facts of the chart's patient: they print in no document, but they are its chart. */
export async function loadPatientSafetyFacts(
  dbOrTx: TenantTx,
  chart: PatientChart,
): Promise<PatientSafetyFacts> {
  const { patientId } = chart;
  // One transaction client runs one query at a time, so these are awaited in order.
  const allergyRows = await dbOrTx
    .select({
      substance: patientAllergies.substance,
      severity: patientAllergies.severity,
      verification: patientAllergies.verification,
    })
    .from(patientAllergies)
    .where(and(eq(patientAllergies.patientId, patientId), eq(patientAllergies.status, "ACTIVE")));
  const pendingReports = await loadPendingAllergyReports(dbOrTx, patientId);
  const medicationRows = await selectCurrentMedications(dbOrTx, patientId);
  return {
    activeAllergies: [
      ...allergyRows,
      ...pendingReports.map((report) => ({
        substance: report.reportedText,
        severity: null,
        patientReported: true,
      })),
    ],
    activeMedications: medicationRows.map((row) => row.medicationName),
  };
}

/**
 * Applies the issuance policy with the patient's active allergies, pending patient-reported
 * allergies and medications as stored now. Throws `PrescriptionIssuanceRejectedError` (422) when a Portaria 344 / RDC 471 rule
 * is broken, and `PrescriptionSafetyAckRequiredError` (422) when a CRITICAL alert is not
 * covered by the request's override.
 */
export async function approvePrescriptionIssuance(
  dbOrTx: TenantTx,
  chart: PatientChart,
  request: PrescriptionIssuanceRequest,
  issuer: PrescriptionIssuerContext,
): Promise<ApprovedPrescriptionIssuance> {
  const safetyFacts = await loadPatientSafetyFacts(dbOrTx, chart);
  const decision = decidePrescriptionIssuance(request, { ...safetyFacts, ...issuer });
  switch (decision.outcome) {
    case "REJECT":
      throw new PrescriptionIssuanceRejectedError(decision.rejection);
    case "SAFETY_ACK_REQUIRED":
      throw new PrescriptionSafetyAckRequiredError(decision.alerts);
    case "ISSUE":
      return {
        category: decision.category,
        classifiedItems: decision.classifiedItems,
        safetyReview: decision.safetyReview,
        overriddenAlerts: decision.overriddenAlerts,
      };
  }
}

/**
 * `PRESCRIPTION_SAFETY_OVERRIDDEN` metadata. Alert ids embed medication and allergy
 * names, and any digest of them can be reversed by trying catalog × allergy pairs, so
 * the audit row keeps only each alert's position in the document's
 * `safetyReview.alerts` (the row's `resourceId` names the document) and its kind.
 * The justification never leaves the document.
 */
export function prescriptionSafetyOverrideAuditMetadata(
  overriddenAlerts: readonly OverriddenAlert[],
): Record<string, unknown> {
  return {
    alerts: overriddenAlerts.map(({ alertIndex, kind }) => ({ alertIndex, kind })),
  };
}

/**
 * `CONTROLLED_PRESCRIPTION_BLOCKED` metadata, when the rejection is a form the system
 * cannot print: the lists and forms only, never medication or patient names.
 */
export function controlledPrescriptionBlockedAuditMetadata(
  error: PrescriptionIssuanceRejectedError,
  encounterId: string,
): Record<string, unknown> | null {
  const rejection = error.rejection;
  if (rejection.code !== "CONTROLLED_PRESCRIPTION_FORM_REQUIRED") {
    return null;
  }
  return {
    encounterId,
    blocked: rejection.blockedItems.map(({ list, requiredForm }) => ({ list, requiredForm })),
  };
}
