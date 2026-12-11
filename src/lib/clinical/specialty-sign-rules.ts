import { ClinicalValidationError } from "./clinical-errors";
import type { SpecialtyPayload } from "./clinical-schemas";
import { isVersionedPayload, versionedPayloadContent } from "./versioned-payload";

/**
 * Rules a payload must meet to be signed, beyond its schema: a draft may be incomplete, a signed
 * prontuário may not (spec 04, D7). Each payload version declares its own; v1 payloads have none.
 * Refuses with 422 and a pt-BR message.
 */
export function assertSpecialtyPayloadSignable(payload: SpecialtyPayload): void {
  const issue = isVersionedPayload(payload) ? versionedPayloadContent(payload).signIssue() : null;
  if (issue !== null) {
    throw new ClinicalValidationError(issue.messagePt, undefined, issue.code);
  }
}
