import { describe, expect, it } from "vitest";
import {
  evaluatePrescriptionSafetyWithReports,
  SUSPECTED_ALLERGY_MARK_PT,
} from "./reported-allergy-safety";

describe("prescription alerts for confirmed and suspected allergies (spec 04, D7)", () => {
  it("alerts a suspected allergy exactly like a confirmed one, labelled Suspeita", () => {
    const confirmed = evaluatePrescriptionSafetyWithReports({
      prescribedMedications: ["Amoxicilina 500 mg"],
      activeAllergies: [{ substance: "Penicilina", severity: "SEVERE", verification: "CONFIRMED" }],
      activeMedications: [],
    });
    const suspected = evaluatePrescriptionSafetyWithReports({
      prescribedMedications: ["Amoxicilina 500 mg"],
      activeAllergies: [{ substance: "Penicilina", severity: "SEVERE", verification: "SUSPECTED" }],
      activeMedications: [],
    });

    expect(SUSPECTED_ALLERGY_MARK_PT).toBe("(alergia suspeita)");
    expect(suspected.map(({ kind, severity }) => ({ kind, severity }))).toEqual(
      confirmed.map(({ kind, severity }) => ({ kind, severity })),
    );
    expect(confirmed[0]?.severity).toBe("CRITICAL");
    expect(confirmed[0]?.titlePt).not.toContain(SUSPECTED_ALLERGY_MARK_PT);
    expect(suspected[0]?.titlePt).toBe(
      `${confirmed[0]?.titlePt ?? ""} ${SUSPECTED_ALLERGY_MARK_PT}`,
    );
  });

  it("does not label as suspected a substance that is also confirmed", () => {
    const alerts = evaluatePrescriptionSafetyWithReports({
      prescribedMedications: ["Dipirona 1 g"],
      activeAllergies: [
        { substance: "Dipirona", severity: "MILD", verification: "SUSPECTED" },
        { substance: "Dipirona", severity: "SEVERE", verification: "CONFIRMED" },
      ],
      activeMedications: [],
    });

    expect(alerts.length).toBeGreaterThan(0);
    expect(alerts.every((alert) => !alert.titlePt.includes(SUSPECTED_ALLERGY_MARK_PT))).toBe(true);
  });
});
