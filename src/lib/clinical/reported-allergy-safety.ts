import { evaluatePrescriptionSafety } from "./prescription-safety";
import type { ActiveAllergyInput, PrescriptionSafetyAlert } from "./prescription-safety";

export const PATIENT_REPORTED_ALLERGY_MARK_PT = "(relatada pelo paciente, não verificada)";

/**
 * An allergy as the safety engine sees it. `patientReported` marks a pending, unverified report
 * (unknown severity) that still has to raise alerts.
 */
export interface SafetyAllergyInput extends ActiveAllergyInput {
  readonly patientReported?: boolean | undefined;
}

export interface EvaluateSafetyWithReportsInput {
  readonly prescribedMedications: readonly string[];
  readonly activeAllergies: readonly SafetyAllergyInput[];
  readonly activeMedications: readonly string[];
}

/**
 * `evaluatePrescriptionSafety` over recorded and patient-reported allergies. Recorded allergies
 * go first, so when both name the same substance the alert counts as recorded; an alert raised
 * only by a patient report carries `PATIENT_REPORTED_ALLERGY_MARK_PT` in its title.
 */
export function evaluatePrescriptionSafetyWithReports(
  input: EvaluateSafetyWithReportsInput,
): PrescriptionSafetyAlert[] {
  const recorded = input.activeAllergies.filter((allergy) => allergy.patientReported !== true);
  const reported = input.activeAllergies.filter((allergy) => allergy.patientReported === true);
  const recordedSubstances = new Set(recorded.map((allergy) => allergy.substance.trim()));
  const reportedOnly = new Set(
    reported.map((allergy) => allergy.substance.trim()).filter((substance) => !recordedSubstances.has(substance)),
  );

  const alerts = evaluatePrescriptionSafety({
    prescribedMedications: input.prescribedMedications,
    activeAllergies: [...recorded, ...reported],
    activeMedications: input.activeMedications,
  });

  return alerts.map((alert) =>
    alert.kind !== "DRUG_INTERACTION" &&
    alert.kind !== "DUPLICATE_THERAPY" &&
    reportedOnly.has(alert.conflictingWith)
      ? { ...alert, titlePt: `${alert.titlePt} ${PATIENT_REPORTED_ALLERGY_MARK_PT}` }
      : alert,
  );
}
