import { describe, expect, it } from "vitest";
import { BR_MEDICATIONS_CATALOG } from "./br-clinical-catalogs";
import { classifyPrescribedMedication } from "./medication-classification";

describe("classifyPrescribedMedication — antimicrobials (RDC 471/2021)", () => {
  it("recognises every catalog antimicrobial by its DCB once the text no longer matches the catalog", () => {
    const unrecognized = BR_MEDICATIONS_CATALOG.filter((item) => item.isAntimicrobial)
      .map((item) => `${item.name}, uso conforme orientação`)
      .filter((typed) => !classifyPrescribedMedication(typed).isAntimicrobial);

    expect(unrecognized).toEqual([]);
  });

  it("matches whole words only, so a non-antimicrobial sharing letters is not flagged", () => {
    expect(classifyPrescribedMedication("Penicilamina 250 mg").isAntimicrobial).toBe(false);
    expect(classifyPrescribedMedication("Ceftriaxona 1 g").isAntimicrobial).toBe(true);
  });
});
