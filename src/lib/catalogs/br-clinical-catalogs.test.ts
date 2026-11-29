import { describe, expect, it } from "vitest";
import {
  BR_ALLERGENS_CATALOG,
  BR_CONDITIONS_CATALOG,
  BR_EXAMS_CATALOG,
  BR_MEDICATIONS_CATALOG,
  normalizeSearchText,
  searchAllergens,
  searchConditions,
  searchExams,
  searchMedications,
} from "./br-clinical-catalogs";

describe("Brazilian clinical catalogs", () => {
  describe("catalog completeness and uniqueness", () => {
    it("meets minimum curated entry counts for every catalog", () => {
      expect(BR_MEDICATIONS_CATALOG.length).toBeGreaterThanOrEqual(120);
      expect(BR_EXAMS_CATALOG.length).toBeGreaterThanOrEqual(80);
      expect(BR_ALLERGENS_CATALOG.length).toBeGreaterThanOrEqual(45);
      expect(BR_CONDITIONS_CATALOG.length).toBeGreaterThanOrEqual(40);
    });

    it("has unique IDs within every catalog", () => {
      const catalogs = [
        BR_MEDICATIONS_CATALOG,
        BR_EXAMS_CATALOG,
        BR_ALLERGENS_CATALOG,
        BR_CONDITIONS_CATALOG,
      ];

      for (const catalog of catalogs) {
        const ids = catalog.map((item) => item.id);
        expect(new Set(ids).size).toBe(ids.length);
      }
    });
  });

  describe("normalizeSearchText", () => {
    it("removes diacritics, lowercases, and collapses whitespace", () => {
      expect(normalizeSearchText("  Ácido   Úrico  ")).toBe("acido urico");
      expect(normalizeSearchText("Hipertensão Arterial Sistêmica")).toBe(
        "hipertensao arterial sistemica",
      );
      expect(normalizeSearchText("Nitrofurantoína 100 mg")).toBe(
        "nitrofurantoina 100 mg",
      );
      expect(normalizeSearchText("Camarão / Crustáceos")).toBe(
        "camarao / crustaceos",
      );
    });
  });

  describe("accent-insensitive search and ranking", () => {
    it("finds dipirona medications and prioritizes startsWith matches", () => {
      const results = searchMedications("dipirona");
      expect(results.length).toBeGreaterThanOrEqual(3);
      expect(results[0]?.name.toLowerCase().startsWith("dipirona")).toBe(true);
      expect(
        results.some((item) => item.id === "med-dipirona-500-comp"),
      ).toBe(true);
      // An item where "Dipirona" is not at the start should rank after startsWith items
      const firstNonPrefixIndex = results.findIndex(
        (item) => !normalizeSearchText(item.name).startsWith("dipirona"),
      );
      if (firstNonPrefixIndex !== -1) {
        expect(firstNonPrefixIndex).toBeGreaterThan(0);
      }
    });

    it("matches accented entries when queried without accents (acido)", () => {
      const medResults = searchMedications("acido");
      expect(medResults.length).toBeGreaterThanOrEqual(3);
      expect(
        medResults.some((item) => item.name.includes("Ácido Acetilsalicílico")),
      ).toBe(true);
      expect(
        medResults.some((item) => item.name.includes("Ácido Fólico")),
      ).toBe(true);

      const examResults = searchExams("acido");
      expect(examResults[0]?.name).toBe("Ácido Úrico");

      const allergenResults = searchAllergens("acido");
      expect(allergenResults[0]?.name).toBe("Ácido Acetilsalicílico (AAS)");
    });

    it("finds hemograma in exams catalog", () => {
      const results = searchExams("hemograma");
      expect(results.length).toBeGreaterThanOrEqual(1);
      expect(results[0]?.name).toBe("Hemograma Completo");
      expect(results[0]?.category).toBe("Laboratorial");
    });

    it("finds hipertensao in conditions catalog without accents", () => {
      const results = searchConditions("hipertensao");
      expect(results.length).toBeGreaterThanOrEqual(1);
      expect(results[0]?.name).toBe("Hipertensão Arterial Sistêmica");
      expect(results[0]?.cid10Code).toBe("I10");
    });

    it("respects default limit (10) and custom limits", () => {
      expect(searchMedications("")).toHaveLength(10);
      expect(searchExams("", 5)).toHaveLength(5);
      expect(searchAllergens("", 3)).toHaveLength(3);
      expect(searchConditions("", 0)).toHaveLength(0);
    });
  });

  describe("RDC 471 antimicrobial flags", () => {
    const requiredAntimicrobialQueries = [
      "amoxicilina",
      "amoxicilina 875",
      "azitromicina",
      "cefalexina",
      "ciprofloxacino",
      "levofloxacino",
      "metronidazol",
      "nitrofurantoina",
      "sulfametoxazol",
      "claritromicina",
      "doxiciclina",
      "clindamicina",
    ];

    it.each(requiredAntimicrobialQueries)(
      "marks %s as isAntimicrobial: true",
      (query) => {
        const results = searchMedications(query, 5);
        expect(results.length).toBeGreaterThanOrEqual(1);
        expect(results[0]?.isAntimicrobial).toBe(true);
      },
    );

    it("marks non-antimicrobial medications as isAntimicrobial: false", () => {
      for (const query of ["dipirona", "losartana", "omeprazol", "loratadina"]) {
        const results = searchMedications(query, 3);
        expect(results.length).toBeGreaterThanOrEqual(1);
        expect(results[0]?.isAntimicrobial).toBe(false);
      }
    });
  });

  describe("CID-10 mappings for chronic conditions", () => {
    const expectedMappings: ReadonlyArray<readonly [string, string]> = [
      ["Hipertensão Arterial Sistêmica", "I10"],
      ["Diabetes Mellitus Tipo 2", "E11"],
      ["Diabetes Mellitus Tipo 1", "E10"],
      ["Asma Brônquica", "J45"],
      ["Rinite Alérgica", "J30.4"],
      ["Dermatite Atópica", "L20"],
      ["Urticária Crônica", "L50.8"],
      ["Hipotireoidismo", "E03.9"],
      ["Hipertireoidismo", "E05.9"],
      ["Dislipidemia", "E78.5"],
      ["Obesidade", "E66.9"],
      ["Doença do Refluxo Gastroesofágico (DRGE)", "K21"],
      ["Gastrite Crônica", "K29.5"],
      ["Enxaqueca", "G43.9"],
      ["Transtorno de Ansiedade Generalizada", "F41.1"],
      ["Episódio Depressivo", "F32.9"],
      ["Insônia", "G47.0"],
      ["Lombalgia Crônica", "M54.5"],
      ["Doença Renal Crônica", "N18.9"],
      ["Insuficiência Cardíaca", "I50.9"],
      ["Fibrilação Atrial", "I48"],
      ["Anemia Ferropriva", "D50.9"],
    ];

    it.each(expectedMappings)(
      "maps %s to exact CID-10 code %s",
      (conditionName, expectedCid10) => {
        const match = BR_CONDITIONS_CATALOG.find(
          (item) => item.name === conditionName,
        );
        expect(match).toBeDefined();
        expect(match?.cid10Code).toBe(expectedCid10);
      },
    );

    it("supports searching conditions directly by CID-10 code", () => {
      const results = searchConditions("j30.4");
      expect(results[0]?.name).toBe("Rinite Alérgica");
      expect(results[0]?.cid10Code).toBe("J30.4");
    });
  });
});
