import { describe, expect, it } from "vitest";
import { decideGroupedPrescriptionIssuance } from "./grouped-prescription-policy";
import type { PrescriptionIssuanceFacts } from "./prescription-issuance-policy";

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

const SERTRALINE = {
  medication: "Cloridrato de Sertralina 50 mg (comprimido)",
  catalogId: "med-sertralina-50",
  quantity: "1 caixa (30 comprimidos)",
  duration: "30 dias",
};
const DIPYRONE = { medication: "Dipirona Sódica 500 mg (comprimido)" };
const LINEZOLID = { medication: "Linezolida 600 mg (comprimido)" };
const CLONAZEPAM = { medication: "Clonazepam 0,5 mg (comprimido)" };

describe("decideGroupedPrescriptionIssuance", () => {
  it("issues one document per group, each with the classification of its own items", () => {
    const decision = decideGroupedPrescriptionIssuance({ items: [DIPYRONE, SERTRALINE] }, FACTS);

    expect(decision.outcome).toBe("ISSUE");
    if (decision.outcome !== "ISSUE") return;
    expect(
      decision.documents.map(({ category, itemIndexes }) => ({ category, itemIndexes })),
    ).toEqual([
      { category: "SIMPLE", itemIndexes: [0] },
      { category: "CONTROLLED_SPECIAL", itemIndexes: [1] },
    ]);
    expect(decision.documents[1]?.classifiedItems).toEqual([
      {
        catalogId: "med-sertralina-50",
        controlled: {
          list: "C1",
          requiredForm: "RECEITA_CONTROLE_ESPECIAL",
          substanceDcb: "sertralina",
        },
      },
    ]);
  });

  it("evaluates safety over every group together, so an interaction across prescriptions needs one override", () => {
    const blocked = decideGroupedPrescriptionIssuance({ items: [LINEZOLID, SERTRALINE] }, FACTS);

    expect(blocked.outcome).toBe("SAFETY_ACK_REQUIRED");
    if (blocked.outcome !== "SAFETY_ACK_REQUIRED") return;
    expect(blocked.alerts.map(({ kind, severity }) => ({ kind, severity }))).toEqual([
      { kind: "DRUG_INTERACTION", severity: "CRITICAL" },
    ]);

    const issued = decideGroupedPrescriptionIssuance(
      {
        items: [LINEZOLID, SERTRALINE],
        safetyOverride: {
          acknowledgedAlertIds: blocked.alerts.map((alert) => alert.id),
          justification: "Sem alternativa terapêutica; monitorar sinais serotoninérgicos.",
        },
      },
      FACTS,
    );
    expect(issued.outcome).toBe("ISSUE");
    if (issued.outcome !== "ISSUE") return;
    expect(issued.documents).toHaveLength(2);
    expect(issued.safetyReview.override?.acknowledgedAlertIds).toEqual(
      blocked.alerts.map((alert) => alert.id),
    );
  });

  it("still blocks a B1 medication: the whole issuance is refused with the Portaria 344 message", () => {
    const decision = decideGroupedPrescriptionIssuance({ items: [DIPYRONE, CLONAZEPAM] }, FACTS);

    expect(decision).toMatchObject({
      outcome: "REJECT",
      rejection: {
        code: "CONTROLLED_PRESCRIPTION_FORM_REQUIRED",
        blockedItems: [{ itemIndex: 1, list: "B1", requiredForm: "NOTIFICACAO_RECEITA_B" }],
      },
    });
  });

  it("applies the Receita de Controle Especial rules to its group alone", () => {
    const decision = decideGroupedPrescriptionIssuance(
      { items: [DIPYRONE, { ...SERTRALINE, duration: "90 dias" }] },
      FACTS,
    );

    expect(decision).toMatchObject({
      outcome: "REJECT",
      rejection: { code: "CONTROLLED_TREATMENT_LIMIT_EXCEEDED" },
    });
  });

  it("says where to write it when the general instructions name a drug of the RCE (review N11)", () => {
    const decision = decideGroupedPrescriptionIssuance(
      { items: [DIPYRONE, SERTRALINE], body: "Sertralina pela manhã, após o café." },
      FACTS,
    );

    expect(decision).toEqual({
      outcome: "REJECT",
      rejection: {
        code: "CONTROLLED_PRESCRIPTION_INCOMPLETE",
        missing: ["STRUCTURED_ITEMS"],
        message:
          "As orientações gerais citam sertralina, que sai na Receita de Controle Especial. Escreva essa orientação nas orientações do próprio medicamento.",
      },
    });
  });

  it("still asks for an item when the instructions name a controlled drug the prescription does not carry", () => {
    const decision = decideGroupedPrescriptionIssuance(
      { items: [DIPYRONE], body: "Sertralina pela manhã." },
      FACTS,
    );

    expect(decision).toMatchObject({
      outcome: "REJECT",
      rejection: {
        code: "CONTROLLED_PRESCRIPTION_INCOMPLETE",
        message:
          "A Receita de Controle Especial exige os medicamentos como itens da receita, com quantidade e duração. Complete os dados para emitir.",
      },
    });
  });
});
