import { describe, expect, it } from "vitest";
import { BR_MEDICATIONS_CATALOG } from "./br-clinical-catalogs";

/** Default posology corrected by the 2026-12-16 audit of the catalog (checklist P15, Anexo D). */

function entry(id: string) {
  const item = BR_MEDICATIONS_CATALOG.find((candidate) => candidate.id === id);
  if (item === undefined) {
    throw new Error(`catalog entry ${id} not found`);
  }
  return item;
}

describe("catalog default posology", () => {
  // Bula da azitromicina (ANVISA): "dose total de 1500 mg ... em doses diárias de 500 mg, durante
  // 3 dias"; children "dose total de 30 mg/kg ... 10 mg/kg, durante 3 dias". The default of 5 days
  // at those daily doses gave 2.5 g (adult) and 50 mg/kg (child), 67% over the labelled total.
  it("proposes azithromycin for 3 days, the labelled total dose", () => {
    expect(entry("med-azitromicina-500")).toMatchObject({
      defaultDuration: "3 dias",
      defaultQuantity: "1 caixa (3 comprimidos)",
    });
    expect(entry("med-azitromicina-200-susp").defaultDuration).toBe("3 dias");
  });

  // Bula da Novalgina gotas (500 mg/mL, 1 gota = 25 mg): "20 a 40 gotas" is the dose for adults
  // and adolescents over 15; a 9-15 kg child takes 3 to 10 gotas. The bare default is a 4-fold
  // overdose if accepted for a small child, so it now says whom it is for.
  it("marks the dipyrone drops default as the adult dose", () => {
    expect(entry("med-dipirona-500-gotas").defaultDosage).toBe(
      "20 a 40 gotas (adultos e maiores de 15 anos; criança: conforme peso)",
    );
  });
});
