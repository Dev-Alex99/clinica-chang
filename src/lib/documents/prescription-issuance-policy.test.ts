import { describe, expect, it } from "vitest";
import { decidePrescriptionIssuance } from "./prescription-issuance-policy";
import type { PrescriptionIssuanceDecision } from "./prescription-issuance-policy";

const AMOXICILLIN = "Amoxicilina 500 mg (cápsula)";
const PENICILLIN_ALLERGY = { substance: "Penicilina", severity: "SEVERE" };
const JUSTIFICATION = "Dessensibilização realizada; benefício supera o risco.";

function alertIdsOf(decision: PrescriptionIssuanceDecision): string[] {
  return decision.outcome === "SAFETY_ACK_REQUIRED" ? decision.alerts.map((alert) => alert.id) : [];
}

describe("decidePrescriptionIssuance", () => {
  it("requires acknowledgement of a CRITICAL allergy alert and returns the current alerts", () => {
    const decision = decidePrescriptionIssuance(
      { medications: [AMOXICILLIN] },
      { activeAllergies: [PENICILLIN_ALLERGY], activeMedications: [] },
    );

    expect(decision.outcome).toBe("SAFETY_ACK_REQUIRED");
    if (decision.outcome !== "SAFETY_ACK_REQUIRED") {
      return;
    }
    expect(decision.alerts).toHaveLength(1);
    expect(decision.alerts[0]).toMatchObject({
      kind: "ALLERGY_CROSS_REACTIVITY",
      severity: "CRITICAL",
      medicationName: AMOXICILLIN,
      conflictingWith: "Penicilina",
    });
  });

  it("issues when the override acknowledges every CRITICAL alert, recording alerts and override in the review", () => {
    const facts = { activeAllergies: [PENICILLIN_ALLERGY], activeMedications: [] };
    const criticalIds = alertIdsOf(decidePrescriptionIssuance({ medications: [AMOXICILLIN] }, facts));

    const decision = decidePrescriptionIssuance(
      {
        medications: [AMOXICILLIN],
        safetyOverride: { acknowledgedAlertIds: criticalIds, justification: JUSTIFICATION },
      },
      facts,
    );

    expect(decision).toEqual({
      outcome: "ISSUE",
      safetyReview: {
        alerts: [{ id: criticalIds[0], kind: "ALLERGY_CROSS_REACTIVITY", severity: "CRITICAL" }],
        override: { acknowledgedAlertIds: criticalIds, justification: JUSTIFICATION },
      },
      overriddenAlerts: [{ id: criticalIds[0], kind: "ALLERGY_CROSS_REACTIVITY" }],
    });
  });

  it("rejects an override that does not cover a CRITICAL alert raised after it was written", () => {
    const before = { activeAllergies: [PENICILLIN_ALLERGY], activeMedications: [] };
    const staleIds = alertIdsOf(decidePrescriptionIssuance({ medications: [AMOXICILLIN] }, before));
    const after = {
      activeAllergies: [PENICILLIN_ALLERGY, { substance: "Amoxicilina", severity: "SEVERE" }],
      activeMedications: [],
    };

    const decision = decidePrescriptionIssuance(
      {
        medications: [AMOXICILLIN],
        safetyOverride: { acknowledgedAlertIds: staleIds, justification: JUSTIFICATION },
      },
      after,
    );

    expect(decision.outcome).toBe("SAFETY_ACK_REQUIRED");
    expect(alertIdsOf(decision)).toHaveLength(2);
    expect(alertIdsOf(decision)).toEqual(expect.arrayContaining(staleIds));
  });

  it("requires acknowledgement of a CRITICAL drug interaction with a continuous medication", () => {
    const decision = decidePrescriptionIssuance(
      { medications: ["Ibuprofeno 600 mg (comprimido)"] },
      { activeAllergies: [], activeMedications: ["Varfarina 5 mg"] },
    );

    expect(decision.outcome).toBe("SAFETY_ACK_REQUIRED");
    if (decision.outcome !== "SAFETY_ACK_REQUIRED") {
      return;
    }
    expect(decision.alerts.map(({ kind, severity }) => ({ kind, severity }))).toEqual([
      { kind: "DRUG_INTERACTION", severity: "CRITICAL" },
    ]);
  });

  it("issues over a WARNING alone and records it in the review without an override", () => {
    const decision = decidePrescriptionIssuance(
      { medications: ["Espironolactona 25 mg (comprimido)"] },
      { activeAllergies: [], activeMedications: ["Losartana Potássica 50 mg (comprimido)"] },
    );

    expect(decision.outcome).toBe("ISSUE");
    if (decision.outcome !== "ISSUE") {
      return;
    }
    expect(decision.overriddenAlerts).toEqual([]);
    expect(decision.safetyReview.override).toBeUndefined();
    expect(decision.safetyReview.alerts.map(({ kind, severity }) => ({ kind, severity }))).toEqual([
      { kind: "DRUG_INTERACTION", severity: "WARNING" },
    ]);
  });

  it("treats a pending patient-reported allergy as an allergy of unknown severity, marked unverified", () => {
    const decision = decidePrescriptionIssuance(
      { medications: ["Dipirona 500 mg (comprimido)"] },
      {
        activeAllergies: [{ substance: "Dipirona e pólen", severity: null, patientReported: true }],
        activeMedications: [],
      },
    );

    expect(decision.outcome).toBe("SAFETY_ACK_REQUIRED");
    if (decision.outcome !== "SAFETY_ACK_REQUIRED") {
      return;
    }
    expect(decision.alerts).toHaveLength(1);
    expect(decision.alerts[0]).toMatchObject({
      kind: "ALLERGY_DIRECT",
      severity: "CRITICAL",
      conflictingWith: "Dipirona e pólen",
      titlePt: "Alergia direta registrada: Dipirona e pólen (relatada pelo paciente, não verificada)",
    });
  });

  it("keeps an alert unmarked when the same substance is also a recorded allergy", () => {
    const decision = decidePrescriptionIssuance(
      { medications: ["Dipirona 500 mg (comprimido)"] },
      {
        activeAllergies: [
          { substance: "Dipirona", severity: "SEVERE" },
          { substance: "Dipirona", severity: null, patientReported: true },
        ],
        activeMedications: [],
      },
    );

    expect(decision.outcome === "SAFETY_ACK_REQUIRED" ? decision.alerts.map((alert) => alert.titlePt) : []).toEqual([
      "Alergia direta registrada: Dipirona",
    ]);
  });
});
