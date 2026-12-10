/** Visual category of an audit action in the admin audit console. */
export type AuditActionTone = "danger" | "success" | "psychology" | "change" | "neutral";

const DANGER_WORDS = new Set(["DENIED", "FAILED", "REVOKED", "DELETED"]);
const SUCCESS_WORDS = new Set(["SIGNED", "CREATED", "COMPLETED", "PAIRED"]);
const CHANGE_WORDS = new Set(["UPDATE", "UPDATED", "CHANGE", "CHANGED", "RESET", "REASSIGNED"]);

/**
 * Picks the badge tone for an audit action code such as `CLINICAL_RECORD_SIGNED`.
 *
 * Codes are compared word by word (split on `_`), so `ENCOUNTER_REASSIGNED` is not read as
 * "signed". Codes that are not in `AUDIT_ACTIONS` (legacy rows) still get a tone.
 */
export function auditActionTone(action: string): AuditActionTone {
  const words = action.toUpperCase().split("_");
  if (words.some((word) => DANGER_WORDS.has(word))) return "danger";
  if (words.some((word) => SUCCESS_WORDS.has(word))) return "success";
  if (words.includes("PSYCHOLOGY")) return "psychology";
  if (words.some((word) => CHANGE_WORDS.has(word))) return "change";
  return "neutral";
}
