import { describe, expect, it } from "vitest";
import { auditActionTone } from "./audit-action-tone";

describe("auditActionTone", () => {
  it.each([
    ["ENCOUNTER_REASSIGNED", "change"],
    ["CLINICAL_RECORD_SIGNED", "success"],
    ["PSYCHOLOGY_RECORD_SIGNED", "success"],
    ["PATIENT_CREATED", "success"],
    ["ACCESS_DENIED", "danger"],
    ["PASSWORD_CHANGE_FAILED", "danger"],
    ["DOCUMENT_REVOKED", "danger"],
    ["PSYCHOLOGY_RECORD_VIEWED", "psychology"],
    ["APPOINTMENT_STATUS_CHANGE", "change"],
    ["PATIENT_UPDATED", "change"],
    ["PATIENT_VIEWED", "neutral"],
  ] as const)("shows %s as %s", (action, tone) => {
    expect(auditActionTone(action)).toBe(tone);
  });

  it("matches whole words, so a word that merely contains another is not mistaken for it", () => {
    expect(auditActionTone("TV_UNPAIRED")).not.toBe("success");
  });
});
