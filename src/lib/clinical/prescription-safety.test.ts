import { describe, expect, it } from "vitest";
import { evaluatePrescriptionSafety } from "./prescription-safety";

describe("evaluatePrescriptionSafety", () => {
  describe("direct allergy alerts", () => {
    it("flags a CRITICAL direct allergy for Dipirona vs Dipirona 500mg", () => {
      const alerts = evaluatePrescriptionSafety({
        prescribedMedications: ["Dipirona 500mg"],
        activeAllergies: [{ substance: "Dipirona", severity: "HIGH" }],
        activeMedications: [],
      });

      expect(alerts).toHaveLength(1);
      expect(alerts[0]).toMatchObject({
        kind: "ALLERGY_DIRECT",
        severity: "CRITICAL",
        medicationName: "Dipirona 500mg",
        conflictingWith: "Dipirona",
      });
    });

    it("handles accent-insensitive and case-insensitive direct allergy matches", () => {
      const alerts = evaluatePrescriptionSafety({
        prescribedMedications: ["Paracetamol 750 mg (comprimido)"],
        activeAllergies: [{ substance: "PARACETAMOL", severity: null }],
        activeMedications: [],
      });

      expect(alerts).toHaveLength(1);
      expect(alerts[0]).toMatchObject({
        kind: "ALLERGY_DIRECT",
        severity: "CRITICAL",
      });
    });
  });

  describe("pharmacological cross-reactivity alerts", () => {
    it("flags Penicilina allergy against Amoxicilina (CRITICAL) and Cefalexina (WARNING)", () => {
      const alerts = evaluatePrescriptionSafety({
        prescribedMedications: [
          "Cefalexina 500 mg (comprimido)",
          "Amoxicilina 500 mg (cápsula)",
        ],
        activeAllergies: [{ substance: "Penicilina", severity: "SEVERE" }],
        activeMedications: [],
      });

      expect(alerts).toHaveLength(2);
      // Sorted CRITICAL first
      expect(alerts[0]).toMatchObject({
        kind: "ALLERGY_CROSS_REACTIVITY",
        severity: "CRITICAL",
        medicationName: "Amoxicilina 500 mg (cápsula)",
        conflictingWith: "Penicilina",
      });
      expect(alerts[1]).toMatchObject({
        kind: "ALLERGY_CROSS_REACTIVITY",
        severity: "WARNING",
        medicationName: "Cefalexina 500 mg (comprimido)",
        conflictingWith: "Penicilina",
      });
    });

    it("detects Axetilcefuroxima as cephalosporin cross-reactive with Penicilina", () => {
      const alerts = evaluatePrescriptionSafety({
        prescribedMedications: ["Axetilcefuroxima 500 mg (comprimido)"],
        activeAllergies: [{ substance: "Penicilina" }],
        activeMedications: [],
      });

      expect(alerts).toHaveLength(1);
      expect(alerts[0]).toMatchObject({
        kind: "ALLERGY_CROSS_REACTIVITY",
        severity: "WARNING",
      });
    });

    it("flags AINEs allergy against Ibuprofeno", () => {
      const alerts = evaluatePrescriptionSafety({
        prescribedMedications: ["Ibuprofeno 600 mg (comprimido)"],
        activeAllergies: [{ substance: "AINEs" }],
        activeMedications: [],
      });

      expect(alerts).toHaveLength(1);
      expect(alerts[0]).toMatchObject({
        kind: "ALLERGY_CROSS_REACTIVITY",
        severity: "CRITICAL",
        medicationName: "Ibuprofeno 600 mg (comprimido)",
        conflictingWith: "AINEs",
      });
    });

    it("flags Dipirona allergy against Dorflex and Buscopan Composto", () => {
      const alerts = evaluatePrescriptionSafety({
        prescribedMedications: ["Dorflex", "Buscopan Composto"],
        activeAllergies: [{ substance: "Dipirona" }],
        activeMedications: [],
      });

      expect(alerts).toHaveLength(2);
      expect(alerts.every((a) => a.kind === "ALLERGY_CROSS_REACTIVITY")).toBe(
        true,
      );
      expect(alerts.every((a) => a.severity === "CRITICAL")).toBe(true);
    });

    it("flags Sulfa allergy against Bactrim/Sulfametoxazol without false positive on Sulfato Ferroso", () => {
      const alerts = evaluatePrescriptionSafety({
        prescribedMedications: [
          "Sulfametoxazol 800 mg + Trimetoprima 160 mg",
          "Sulfato Ferroso 40 mg (comprimido)",
        ],
        activeAllergies: [{ substance: "Sulfa" }],
        activeMedications: [],
      });

      expect(alerts).toHaveLength(1);
      expect(alerts[0]).toMatchObject({
        kind: "ALLERGY_CROSS_REACTIVITY",
        severity: "CRITICAL",
        medicationName: "Sulfametoxazol 800 mg + Trimetoprima 160 mg",
        conflictingWith: "Sulfa",
      });
    });

    it("flags Macrolide, Fluoroquinolone, and Iodine cross-reactivity groups", () => {
      const alerts = evaluatePrescriptionSafety({
        prescribedMedications: [
          "Azitromicina 500 mg (comprimido)",
          "Levofloxacino 500 mg (comprimido)",
          "Amiodarona 200 mg",
        ],
        activeAllergies: [
          { substance: "Eritromicina" },
          { substance: "Ciprofloxacino" },
          { substance: "Contraste Iodado" },
        ],
        activeMedications: [],
      });

      const allergyAlerts = alerts.filter(
        (a) => a.kind === "ALLERGY_CROSS_REACTIVITY",
      );
      expect(allergyAlerts).toHaveLength(3);
    });
  });

  describe("drug-drug interactions", () => {
    it("flags WARNING for Losartana (active) + Ibuprofeno (prescribed)", () => {
      const alerts = evaluatePrescriptionSafety({
        prescribedMedications: ["Ibuprofeno 600 mg (comprimido)"],
        activeAllergies: [],
        activeMedications: ["Losartana Potássica 50 mg"],
      });

      expect(alerts).toHaveLength(1);
      expect(alerts[0]).toMatchObject({
        kind: "DRUG_INTERACTION",
        severity: "WARNING",
        medicationName: "Ibuprofeno 600 mg (comprimido)",
        conflictingWith: "Losartana Potássica 50 mg",
      });
    });

    it("flags CRITICAL for Fluoxetina + Tramadol (serotonin syndrome)", () => {
      const alerts = evaluatePrescriptionSafety({
        prescribedMedications: ["Cloridrato de Tramadol 50 mg (cápsula)"],
        activeAllergies: [],
        activeMedications: ["Fluoxetina 20 mg"],
      });

      expect(alerts).toHaveLength(1);
      expect(alerts[0]).toMatchObject({
        kind: "DRUG_INTERACTION",
        severity: "CRITICAL",
        medicationName: "Cloridrato de Tramadol 50 mg (cápsula)",
        conflictingWith: "Fluoxetina 20 mg",
      });
    });

    it("flags CRITICAL for Varfarina + Diclofenaco (bleeding risk)", () => {
      const alerts = evaluatePrescriptionSafety({
        prescribedMedications: ["Diclofenaco Sódico 50 mg (comprimido)"],
        activeAllergies: [],
        activeMedications: ["Varfarina Sódica 5 mg"],
      });

      expect(alerts).toHaveLength(1);
      expect(alerts[0]).toMatchObject({
        kind: "DRUG_INTERACTION",
        severity: "CRITICAL",
        medicationName: "Diclofenaco Sódico 50 mg (comprimido)",
        conflictingWith: "Varfarina Sódica 5 mg",
      });
    });

    it("flags high-impact intra-prescription and active-medication interactions", () => {
      const alerts = evaluatePrescriptionSafety({
        prescribedMedications: [
          "Metronidazol 400 mg (comprimido)",
          "Prednisona 20 mg (comprimido)",
          "Cetoprofeno 100 mg (comprimido revestido)",
          "Azitromicina 500 mg (comprimido)",
          "Clonazepam 2 mg",
          "Paracetamol 500 mg + Fosfato de Codeína 30 mg",
        ],
        activeAllergies: [],
        activeMedications: [
          "Varfarina 5 mg",
          "Enalapril 10 mg",
          "Espironolactona 25 mg",
          "Ondansetrona 8 mg",
          "Sinvastatina 20 mg",
        ],
      });

      const kinds = alerts.map((a) => a.kind);
      expect(kinds.every((k) => k === "DRUG_INTERACTION")).toBe(true);
      // Includes CRITICAL: Metronidazol+Varfarina, Cetoprofeno+Varfarina, Azitromicina+Varfarina, Clonazepam+Codeína
      const criticalCount = alerts.filter(
        (a) => a.severity === "CRITICAL",
      ).length;
      expect(criticalCount).toBeGreaterThanOrEqual(4);
      // Includes WARNING: Prednisona+Cetoprofeno, Cetoprofeno+Enalapril, Azitromicina+Ondansetrona, Azitromicina+Sinvastatina
      const warningCount = alerts.filter(
        (a) => a.severity === "WARNING",
      ).length;
      expect(warningCount).toBeGreaterThanOrEqual(4);
      // CRITICAL must come before WARNING
      const firstWarningIdx = alerts.findIndex((a) => a.severity === "WARNING");
      const lastCriticalIdx = alerts.findLastIndex(
        (a) => a.severity === "CRITICAL",
      );
      expect(lastCriticalIdx).toBeLessThan(firstWarningIdx);
    });

    it("flags IECA/BRA + Espironolactona hyperkalemia warning", () => {
      const alerts = evaluatePrescriptionSafety({
        prescribedMedications: ["Espironolactona 25 mg"],
        activeAllergies: [],
        activeMedications: ["Ramipril 5 mg"],
      });

      expect(alerts).toHaveLength(1);
      expect(alerts[0]).toMatchObject({
        kind: "DRUG_INTERACTION",
        severity: "WARNING",
      });
    });

    it("flags SSRI + NSAID GI bleeding warning", () => {
      const alerts = evaluatePrescriptionSafety({
        prescribedMedications: ["Nimesulida 100 mg (comprimido)"],
        activeAllergies: [],
        activeMedications: ["Sertralina 50 mg"],
      });

      expect(alerts).toHaveLength(1);
      expect(alerts[0]).toMatchObject({
        kind: "DRUG_INTERACTION",
        severity: "WARNING",
      });
    });
  });

  describe("duplicate therapy checks", () => {
    it("detects duplicate identical medication within the same prescription", () => {
      const alerts = evaluatePrescriptionSafety({
        prescribedMedications: [
          "Dipirona 500mg",
          "Dipirona Sódica 1 g (comprimido)",
        ],
        activeAllergies: [],
        activeMedications: [],
      });

      expect(alerts).toHaveLength(1);
      expect(alerts[0]).toMatchObject({
        kind: "DUPLICATE_THERAPY",
        severity: "WARNING",
        medicationName: "Dipirona Sódica 1 g (comprimido)",
        conflictingWith: "Dipirona 500mg",
      });
    });

    it("detects prescribed medication already active in continuous medications", () => {
      const alerts = evaluatePrescriptionSafety({
        prescribedMedications: ["Losartana Potássica 50 mg"],
        activeAllergies: [],
        activeMedications: ["Losartana 50mg"],
      });

      expect(alerts).toHaveLength(1);
      expect(alerts[0]).toMatchObject({
        kind: "DUPLICATE_THERAPY",
        severity: "WARNING",
        medicationName: "Losartana Potássica 50 mg",
        conflictingWith: "Losartana 50mg",
      });
    });
  });

  describe("clean prescriptions and deduplication", () => {
    it("returns an empty array for clean safe prescriptions", () => {
      const alerts = evaluatePrescriptionSafety({
        prescribedMedications: [
          "Paracetamol 500 mg (comprimido)",
          "Loratadina 10 mg (comprimido)",
        ],
        activeAllergies: [
          { substance: "Poeira Doméstica", severity: "MODERATE" },
          { substance: "Penicilina", severity: "SEVERE" },
        ],
        activeMedications: ["Metformina 850 mg", "Levotiroxina 50 mcg"],
      });

      expect(alerts).toEqual([]);
    });

    it("returns an empty array when no medications are prescribed", () => {
      const alerts = evaluatePrescriptionSafety({
        prescribedMedications: ["", "   "],
        activeAllergies: [{ substance: "Dipirona" }],
        activeMedications: ["Varfarina 5 mg"],
      });

      expect(alerts).toEqual([]);
    });

    it("deduplicates identical alerts and sorts CRITICAL before WARNING", () => {
      const alerts = evaluatePrescriptionSafety({
        prescribedMedications: [
          "Ibuprofeno 400 mg",
          "Ibuprofeno 600 mg",
          "Dipirona 500mg",
        ],
        activeAllergies: [
          { substance: "Dipirona" },
          { substance: "Dipirona" },
        ],
        activeMedications: ["Losartana 50 mg"],
      });

      const directDipironaAlerts = alerts.filter(
        (a) => a.kind === "ALLERGY_DIRECT",
      );
      expect(directDipironaAlerts).toHaveLength(1);
      expect(alerts[0]?.severity).toBe("CRITICAL");
    });
  });
});
