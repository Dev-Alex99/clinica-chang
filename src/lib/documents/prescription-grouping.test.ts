import { describe, expect, it } from "vitest";
import { groupPrescriptionItems } from "./prescription-grouping";

const SERTRALINE = {
  medication: "Cloridrato de Sertralina 50 mg (comprimido)",
  catalogId: "med-sertralina-50",
};
const DIPYRONE = { medication: "Dipirona Sódica 500 mg (comprimido)" };
const LORATADINE = { medication: "Loratadina 10 mg" };
const AMOXICILLIN = { medication: "Amoxicilina 500 mg (cápsula)" };
const CLONAZEPAM = { medication: "Clonazepam 0,5 mg (comprimido)" };

describe("groupPrescriptionItems (Portaria 344 / RDC 471 rules of spec 01, ticket 04)", () => {
  it("splits a C1 item from two simple ones: a simple prescription and a Receita de Controle Especial", () => {
    expect(groupPrescriptionItems([DIPYRONE, SERTRALINE, LORATADINE])).toEqual({
      groups: [
        { category: "SIMPLE", itemIndexes: [0, 2], carriesBody: true },
        { category: "CONTROLLED_SPECIAL", itemIndexes: [1], carriesBody: false },
      ],
      blocked: [],
    });
  });

  it("keeps an antimicrobial and a simple item on one antimicrobial prescription", () => {
    expect(groupPrescriptionItems([LORATADINE, AMOXICILLIN])).toEqual({
      groups: [{ category: "ANTIMICROBIAL", itemIndexes: [0, 1], carriesBody: true }],
      blocked: [],
    });
  });

  it("blocks a B1 item, which needs a Notificação de Receita B, and issues the rest", () => {
    expect(groupPrescriptionItems([DIPYRONE, CLONAZEPAM])).toEqual({
      groups: [{ category: "SIMPLE", itemIndexes: [0], carriesBody: true }],
      blocked: [
        {
          itemIndex: 1,
          medication: CLONAZEPAM.medication,
          list: "B1",
          requiredForm: "NOTIFICACAO_RECEITA_B",
        },
      ],
    });
  });

  it("puts the general instructions on the Receita de Controle Especial when it is the only prescription", () => {
    expect(groupPrescriptionItems([SERTRALINE], { body: "Retorno em 30 dias." })).toEqual({
      groups: [{ category: "CONTROLLED_SPECIAL", itemIndexes: [0], carriesBody: true }],
      blocked: [],
    });
  });

  it("derives an antimicrobial prescription from the general instructions or the doctor's mark", () => {
    expect(
      groupPrescriptionItems([LORATADINE], { body: "Após a azitromicina, manter repouso." }).groups,
    ).toEqual([{ category: "ANTIMICROBIAL", itemIndexes: [0], carriesBody: true }]);
    expect(
      groupPrescriptionItems([{ medication: "Antibiótico manipulado" }], {
        markAsAntimicrobial: true,
      }).groups,
    ).toEqual([{ category: "ANTIMICROBIAL", itemIndexes: [0], carriesBody: true }]);
  });

  it("issues a prescription of general instructions alone as one simple prescription", () => {
    expect(groupPrescriptionItems([], { body: "Repouso relativo." })).toEqual({
      groups: [{ category: "SIMPLE", itemIndexes: [], carriesBody: true }],
      blocked: [],
    });
    expect(groupPrescriptionItems([])).toEqual({ groups: [], blocked: [] });
  });
});
