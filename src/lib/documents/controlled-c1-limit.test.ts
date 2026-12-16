import { describe, expect, it } from "vitest";
import { decideGroupedPrescriptionIssuance } from "./grouped-prescription-policy";
import { groupPrescriptionItems } from "./prescription-grouping";
import { decidePrescriptionIssuance } from "./prescription-issuance-policy";
import type { PrescriptionIssuanceFacts } from "./prescription-issuance-policy";

/**
 * Portaria SVS/MS nº 344/1998, Art. 57: "A prescrição poderá conter em cada receita, no máximo
 * 3 (três) substâncias constantes da lista 'C1' ... ou medicamentos que as contenham."
 * (https://bvsms.saude.gov.br/bvs/saudelegis/svs/1998/prt0344_12_05_1998_rep.html). Before the
 * 2026-12-16 audit every C1 item of a consultation went on one RCE, which a pharmacy must refuse.
 */

const FACTS: PrescriptionIssuanceFacts = {
  activeAllergies: [],
  activeMedications: [],
  patientAddress: {
    street: "Rua das Flores",
    number: "10",
    neighborhood: "Centro",
    city: "Pau Brasil",
    uf: "BA",
  },
  clinicPhone: "(73) 3284-1234",
};

function rceItem(medication: string) {
  return { medication, quantity: "1 caixa (30 comprimidos)", duration: "30 dias" };
}

const SERTRALINE = rceItem("Sertralina 50 mg");
const FLUOXETINE = rceItem("Fluoxetina 20 mg");
const AMITRIPTYLINE = rceItem("Amitriptilina 25 mg");
const PREGABALIN = rceItem("Pregabalina 75 mg");
const TESTOSTERONE = rceItem("Cipionato de Testosterona 200 mg/mL");
const DIPYRONE = { medication: "Dipirona Sódica 500 mg (comprimido)" };

describe("at most three C1 substances per Receita de Controle Especial (Portaria 344, Art. 57)", () => {
  it("keeps three C1 items on one RCE", () => {
    expect(groupPrescriptionItems([SERTRALINE, FLUOXETINE, AMITRIPTYLINE]).groups).toEqual([
      { category: "CONTROLLED_SPECIAL", itemIndexes: [0, 1, 2], carriesBody: true },
    ]);
  });

  it("splits a fourth C1 item onto a second RCE; a C5 item does not count", () => {
    expect(
      groupPrescriptionItems([
        DIPYRONE,
        SERTRALINE,
        FLUOXETINE,
        TESTOSTERONE,
        AMITRIPTYLINE,
        PREGABALIN,
      ]).groups,
    ).toEqual([
      { category: "SIMPLE", itemIndexes: [0], carriesBody: true },
      { category: "CONTROLLED_SPECIAL", itemIndexes: [1, 2, 3, 4], carriesBody: false },
      { category: "CONTROLLED_SPECIAL", itemIndexes: [5], carriesBody: false },
    ]);
  });

  it("issues the split RCEs as separate documents", () => {
    const decision = decideGroupedPrescriptionIssuance(
      { items: [SERTRALINE, FLUOXETINE, AMITRIPTYLINE, PREGABALIN] },
      FACTS,
    );
    expect(decision.outcome).toBe("ISSUE");
    if (decision.outcome !== "ISSUE") return;
    expect(decision.documents.map((document) => document.itemIndexes)).toEqual([[0, 1, 2], [3]]);
  });

  it("refuses a single RCE with four C1 substances", () => {
    const decision = decidePrescriptionIssuance(
      { items: [SERTRALINE, FLUOXETINE, AMITRIPTYLINE, PREGABALIN] },
      FACTS,
    );
    expect(decision).toMatchObject({
      outcome: "REJECT",
      rejection: { code: "CONTROLLED_C1_SUBSTANCE_LIMIT_EXCEEDED" },
    });
  });
});
