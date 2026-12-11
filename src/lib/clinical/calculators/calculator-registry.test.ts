import { describe, expect, it } from "vitest";

import { CALCULATOR_IDS, calculatorById } from "./calculator-registry";

describe("calculator registry", () => {
  it.each([
    "naegele_lmp",
    "robinson_crl",
    "hadlock_ga_bpd",
    "hadlock_ga_hc",
    "hadlock_ga_ac",
    "hadlock_ga_fl",
    "hadlock_ga_combined",
    "hadlock_efw",
  ])("registers the obstetric calculator %s", (id) => {
    expect(CALCULATOR_IDS).toContain(id);
  });

  it.each(["who_growth_for_age", "corrected_age"])(
    "registers the WHO growth calculator %s",
    (id) => {
      expect(CALCULATOR_IDS).toContain(id);
    },
  );

  it.each(CALCULATOR_IDS.map((id) => [id]))(
    "%s cites its source and awaits clinical validation",
    (id) => {
      const calculator = calculatorById(id);
      expect(calculator.id).toBe(id);
      expect(calculator.labelPt).not.toBe("");
      expect(calculator.source).not.toBe("");
      expect(calculator.clinicalValidation).toBe("PENDING");
    },
  );
});
