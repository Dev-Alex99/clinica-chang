import type { AllergyVerification } from "@/db/schema/enums";
import { evaluatePrescriptionSafety } from "./prescription-safety";
import type { ActiveAllergyInput, PrescriptionSafetyAlert } from "./prescription-safety";

export const PATIENT_REPORTED_ALLERGY_MARK_PT = "(relatada pelo paciente, não verificada)";
export const SUSPECTED_ALLERGY_MARK_PT = "(alergia suspeita)";

/**
 * An allergy as the safety engine sees it. `patientReported` marks a pending, unverified report
 * (unknown severity) that still has to raise alerts. A recorded allergy is `CONFIRMED` unless it
 * says `SUSPECTED`; both alert alike (spec 04, D7).
 */
export interface SafetyAllergyInput extends ActiveAllergyInput {
  readonly patientReported?: boolean | undefined;
  readonly verification?: AllergyVerification | undefined;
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
    reported
      .map((allergy) => allergy.substance.trim())
      .filter((substance) => !recordedSubstances.has(substance)),
  );
  const confirmedSubstances = new Set(
    recorded
      .filter((allergy) => allergy.verification !== "SUSPECTED")
      .map((allergy) => allergy.substance.trim()),
  );
  const suspectedOnly = new Set(
    recorded
      .filter((allergy) => allergy.verification === "SUSPECTED")
      .map((allergy) => allergy.substance.trim())
      .filter((substance) => !confirmedSubstances.has(substance)),
  );

  const alerts = evaluatePrescriptionSafety({
    prescribedMedications: input.prescribedMedications,
    activeAllergies: [...recorded, ...reported],
    activeMedications: input.activeMedications,
  });

  return alerts.map((alert) => {
    if (alert.kind === "DRUG_INTERACTION" || alert.kind === "DUPLICATE_THERAPY") {
      return alert;
    }
    if (reportedOnly.has(alert.conflictingWith)) {
      return { ...alert, titlePt: `${alert.titlePt} ${PATIENT_REPORTED_ALLERGY_MARK_PT}` };
    }
    if (suspectedOnly.has(alert.conflictingWith)) {
      return { ...alert, titlePt: `${alert.titlePt} ${SUSPECTED_ALLERGY_MARK_PT}` };
    }
    return alert;
  });
}
