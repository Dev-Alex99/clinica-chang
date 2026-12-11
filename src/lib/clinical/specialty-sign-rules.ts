import { ClinicalValidationError } from "./clinical-errors";
import type { SpecialtyPayload } from "./clinical-schemas";
import { prickTestSignIssue } from "./prick-test";

/**
 * Rules a payload must meet to be signed, beyond its schema: a draft may be incomplete, a signed
 * prontuário may not (spec 04, D7). Refuses with 422 and a pt-BR message.
 */
export function assertSpecialtyPayloadSignable(payload: SpecialtyPayload): void {
  const issue =
    payload.specialty === "ALERGOLOGIA" && payload.schemaVersion === 2
      ? prickTestSignIssue(payload.values.prickTest)
      : null;
  if (issue !== null) {
    throw new ClinicalValidationError(issue, undefined, "PRICK_TEST_CONTROLS_REQUIRED");
  }
}
