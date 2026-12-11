import { describe, expect, it } from "vitest";
import {
  calculatePrickInterpretation,
  prickResultInterpretation,
  prickTestWarningsPt,
  PRICK_POSITIVE_THRESHOLD_MM,
} from "./prick-test";
import type { PrickTest, PrickTestResultV2 } from "./prick-test";
import { PRICK_TEST_PANELS, PRICK_TEST_PANEL_KEYS } from "./prick-test-panels";

describe("prick test interpretation calculator (spec 04, D7; pending clinical validation)", () => {
  it("uses a 3 mm threshold over the negative control", () => {
    expect(PRICK_POSITIVE_THRESHOLD_MM).toBe(3);
  });

  it.each([
    { whealMm: 3, negativeControlMm: 0, expected: "POSITIVE" },
    { whealMm: 2.5, negativeControlMm: 0, expected: "NEGATIVE" },
    { whealMm: 5, negativeControlMm: 2, expected: "POSITIVE" },
    { whealMm: 4.5, negativeControlMm: 2, expected: "NEGATIVE" },
    { whealMm: 0, negativeControlMm: 0, expected: "NEGATIVE" },
    { whealMm: 10, negativeControlMm: 1, expected: "POSITIVE" },
    { whealMm: 1, negativeControlMm: 3, expected: "NEGATIVE" },
    { whealMm: 6, negativeControlMm: null, expected: null },
    { whealMm: null, negativeControlMm: 0, expected: null },
  ])(
    "wheal $whealMm mm over a negative control of $negativeControlMm mm is $expected",
    ({ whealMm, negativeControlMm, expected }) => {
      expect(calculatePrickInterpretation(whealMm, negativeControlMm)).toBe(expected);
    },
  );

  // 4.1 − 1.1 is 2.9999999999999996 in IEEE-754: a wheal exactly 3 mm above saline is positive.
  it.each([
    { whealMm: 4.1, negativeControlMm: 1.1 },
    { whealMm: 4.6, negativeControlMm: 1.6 },
    { whealMm: 5.1, negativeControlMm: 2.1 },
    { whealMm: 5.6, negativeControlMm: 2.6 },
    { whealMm: 6.1, negativeControlMm: 3.1 },
    { whealMm: 6.6, negativeControlMm: 3.6 },
  ])(
    "reads a wheal of $whealMm mm over $negativeControlMm mm (exactly 3 mm) as POSITIVE",
    ({ whealMm, negativeControlMm }) => {
      expect(calculatePrickInterpretation(whealMm, negativeControlMm)).toBe("POSITIVE");
    },
  );

  it("reads a wheal 2.9 mm above saline as NEGATIVE", () => {
    expect(calculatePrickInterpretation(4, 1.1)).toBe("NEGATIVE");
  });

  it("lets the doctor mark a result Duvidoso over the calculated interpretation", () => {
    expect(
      prickResultInterpretation(
        { allergen: "Gato", whealMm: 8, erythemaMm: 20, interpretation: "EQUIVOCAL" },
        controls(6, 0),
      ),
    ).toBe("EQUIVOCAL");
    expect(
      prickResultInterpretation(
        { allergen: "Gato", whealMm: 8, erythemaMm: 20, interpretation: null },
        controls(6, 0),
      ),
    ).toBe("POSITIVE");
  });
});

function controls(positiveControlMm: number | null, negativeControlMm: number | null): PrickTest {
  return {
    panelKey: "CUSTOM",
    antihistamineSuspended: "YES",
    positiveControlMm,
    negativeControlMm,
    results: [],
  };
}

const MITE: PrickTestResultV2 = {
  allergen: "Ácaro",
  whealMm: 1,
  erythemaMm: null,
  interpretation: null,
};

// Heinzerling et al., Clin Transl Allergy 2013;3:3; Bernstein et al., Ann Allergy Asthma Immunol
// 2008;100(3 Suppl 3):S1-148. Thresholds pending clinical validation (Dra. Adalfa).
describe("prick test control validity (pending clinical validation)", () => {
  it("does not read a result NEGATIVE when the histamine control did not react", () => {
    expect(prickResultInterpretation(MITE, controls(1, 0))).toBe("NOT_INTERPRETABLE");
    expect(prickResultInterpretation(MITE, controls(3.1, 1.1))).toBe("NOT_INTERPRETABLE");
    expect(prickTestWarningsPt({ ...controls(1, 0), results: [MITE] })).toContain(
      "Controle positivo não reativo: resultados negativos não interpretáveis.",
    );
  });

  it("still reads a result POSITIVE when the histamine control did not react", () => {
    expect(prickResultInterpretation({ ...MITE, whealMm: 5 }, controls(1, 0))).toBe("POSITIVE");
  });

  it("reads a result NEGATIVE when histamine reacts at least 3 mm above saline", () => {
    expect(prickResultInterpretation(MITE, controls(4.1, 1.1))).toBe("NEGATIVE");
    expect(prickTestWarningsPt(controls(4.1, 1.1))).toEqual([]);
  });

  it("warns of dermographism when saline reaches 3 mm", () => {
    expect(prickTestWarningsPt(controls(9, 3))).toEqual([
      "Controle negativo ≥ 3 mm (possível dermografismo): resultados positivos podem ser falsos positivos.",
    ]);
    expect(prickTestWarningsPt(controls(9, 2.9))).toEqual([]);
  });

  it("says nothing of the controls until both are measured", () => {
    expect(prickResultInterpretation(MITE, controls(null, 0))).toBe("NEGATIVE");
    expect(prickTestWarningsPt(controls(null, 0))).toEqual([]);
  });

  it("warns when the antihistamine suspension was not confirmed, as when it was not done", () => {
    expect(prickTestWarningsPt({ ...controls(6, 0), antihistamineSuspended: "NO" })).toEqual([
      "Paciente não suspendeu os anti-histamínicos: o prick test pode dar falso negativo.",
    ]);
    expect(prickTestWarningsPt({ ...controls(6, 0), antihistamineSuspended: "UNKNOWN" })).toEqual([
      "Suspensão dos anti-histamínicos não confirmada: o prick test pode dar falso negativo.",
    ]);
    expect(prickTestWarningsPt(null)).toEqual([]);
  });
});

describe("prick test panels as repository data", () => {
  it("ships the standard aeroallergen, food and custom panels with distinct allergens", () => {
    expect(PRICK_TEST_PANEL_KEYS).toEqual(["AEROALLERGENS_STANDARD", "FOODS", "CUSTOM"]);
    expect(PRICK_TEST_PANELS.CUSTOM.allergens).toEqual([]);
    for (const key of PRICK_TEST_PANEL_KEYS) {
      const { allergens } = PRICK_TEST_PANELS[key];
      expect(new Set(allergens.map((allergen) => allergen.toLocaleLowerCase("pt-BR"))).size).toBe(
        allergens.length,
      );
      for (const allergen of allergens) {
        // Each allergen is the qualifier of its observation, at most 120 characters.
        expect(allergen.length).toBeLessThanOrEqual(120);
      }
    }
    expect(PRICK_TEST_PANELS.AEROALLERGENS_STANDARD.allergens).toContain(
      "Dermatophagoides pteronyssinus",
    );
    expect(PRICK_TEST_PANELS.FOODS.allergens).toContain("Leite de vaca");
  });
});
