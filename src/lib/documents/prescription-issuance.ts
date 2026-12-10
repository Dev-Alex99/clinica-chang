import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { patientAllergies, patientMedications } from "@/db/schema";
import type { DbOrTx } from "@/lib/audit/audit-service";
import { loadPendingAllergyReports } from "@/lib/clinical/allergy-report-service";
import {
  decidePrescriptionIssuance,
  PrescriptionSafetyAckRequiredError,
} from "./prescription-issuance-policy";
import type {
  OverriddenAlert,
  PatientSafetyFacts,
  PrescriptionIssuanceRequest,
  PrescriptionSafetyReview,
} from "./prescription-issuance-policy";

export interface ApprovedPrescriptionIssuance {
  readonly safetyReview: PrescriptionSafetyReview;
  readonly overriddenAlerts: readonly OverriddenAlert[];
}

async function loadPatientSafetyFacts(
  dbOrTx: DbOrTx,
  patientId: string,
): Promise<PatientSafetyFacts> {
  // One transaction client runs one query at a time, so these are awaited in order.
  const allergyRows = await dbOrTx
    .select({ substance: patientAllergies.substance, severity: patientAllergies.severity })
    .from(patientAllergies)
    .where(and(eq(patientAllergies.patientId, patientId), eq(patientAllergies.status, "ACTIVE")));
  const pendingReports = await loadPendingAllergyReports(dbOrTx, patientId);
  const medicationRows = await dbOrTx
    .select({ medicationName: patientMedications.medicationName })
    .from(patientMedications)
    .where(and(eq(patientMedications.patientId, patientId), eq(patientMedications.isActive, true)));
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
 * Re-evaluates the prescription against the patient's active allergies, pending patient-reported
 * allergies and medications as stored now. Throws `PrescriptionSafetyAckRequiredError` (422) when a CRITICAL alert is
 * not covered by the request's override.
 */
export async function approvePrescriptionIssuance(
  dbOrTx: DbOrTx,
  patientId: string,
  request: PrescriptionIssuanceRequest,
): Promise<ApprovedPrescriptionIssuance> {
  const decision = decidePrescriptionIssuance(request, await loadPatientSafetyFacts(dbOrTx, patientId));
  if (decision.outcome === "SAFETY_ACK_REQUIRED") {
    throw new PrescriptionSafetyAckRequiredError(decision.alerts);
  }
  return { safetyReview: decision.safetyReview, overriddenAlerts: decision.overriddenAlerts };
}

/**
 * `PRESCRIPTION_SAFETY_OVERRIDDEN` metadata. Alert ids embed medication and allergy
 * names, so they are stored as SHA-256 digests that match the ids in the document's
 * `safetyReview`; the justification never leaves the document.
 */
export function prescriptionSafetyOverrideAuditMetadata(
  overriddenAlerts: readonly OverriddenAlert[],
): Record<string, unknown> {
  return {
    alerts: overriddenAlerts.map((alert) => ({
      idSha256: createHash("sha256").update(alert.id).digest("hex"),
      kind: alert.kind,
    })),
  };
}
