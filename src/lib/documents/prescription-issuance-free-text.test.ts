import { describe, expect, it } from "vitest";
import { decidePrescriptionIssuance } from "./prescription-issuance-policy";
import type {
  PrescriptionIssuanceDecision,
  PrescriptionIssuanceFacts,
  PrescriptionIssuanceRequest,
} from "./prescription-issuance-policy";

/**
 * Everything printed on a prescription is evaluated, not only the item names: the
 * free-text body ("Orientações Gerais") and each item's printed details (dosage, form,
 * route, posology, instructions) go through the same Portaria 344, RDC 471 and safety
 * rules as the items themselves.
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

const DIPYRONE = { medication: "Dipirona Sódica 500 mg (comprimido)" };

const SERTRALINE_ITEM = {
  medication: "Cloridrato de Sertralina 50 mg (comprimido)",
  catalogId: "med-sertralina-50",
  quantity: "1 caixa (30 comprimidos)",
  duration: "30 dias",
};

function decide(
  request: PrescriptionIssuanceRequest,
  facts: Partial<PrescriptionIssuanceFacts> = {},
): PrescriptionIssuanceDecision {
  return decidePrescriptionIssuance(request, { ...FACTS, ...facts });
}

function rejectionOf(decision: PrescriptionIssuanceDecision) {
  if (decision.outcome !== "REJECT") {
    throw new Error(`Expected a rejection, got ${decision.outcome}`);
  }
  return decision.rejection;
}

describe("decidePrescriptionIssuance — controlled drugs in free text", () => {
  it("blocks a B1 drug written in the body next to a structured item", () => {
    const rejection = rejectionOf(
      decide({ items: [DIPYRONE], body: "Clonazepam 2 mg, 1 cp à noite" }),
    );

    expect(rejection).toMatchObject({
      code: "CONTROLLED_PRESCRIPTION_FORM_REQUIRED",
      blockedItems: [
        {
          itemIndex: -1,
          medication: "Clonazepam",
          list: "B1",
          requiredForm: "NOTIFICACAO_RECEITA_B",
        },
      ],
    });
  });

  it.each([
    ["instructions", { instructions: "Se insônia, associar clonazepam 2 mg" }],
    ["dosage", { dosage: "1 cp + alprazolam 0,5 mg" }],
    ["frequency", { frequency: "8/8h; à noite diazepam 10 mg" }],
    ["pharmaceuticalForm", { pharmaceuticalForm: "comprimido com zolpidem" }],
    ["route", { route: "oral, com lorazepam" }],
  ])("blocks a B1 drug named in an item's %s", (_field, details) => {
    const rejection = rejectionOf(decide({ items: [{ ...DIPYRONE, ...details }] }));

    expect(rejection.code).toBe("CONTROLLED_PRESCRIPTION_FORM_REQUIRED");
  });

  it("requires structured items for a C1 drug written in the body next to another item", () => {
    const rejection = rejectionOf(
      decide({ items: [DIPYRONE], body: "Fluoxetina 20 mg pela manhã" }),
    );

    expect(rejection).toMatchObject({
      code: "CONTROLLED_PRESCRIPTION_INCOMPLETE",
      missing: ["STRUCTURED_ITEMS"],
    });
  });

  it("accepts a body that restates the structured C1 item it accompanies", () => {
    const decision = decide({
      items: [SERTRALINE_ITEM],
      body: "Tomar a sertralina sempre pela manhã.",
    });

    expect(decision).toMatchObject({ outcome: "ISSUE", category: "CONTROLLED_SPECIAL" });
  });

  it("requires structured items for an antimicrobial written in the body of a Receita de Controle Especial", () => {
    const rejection = rejectionOf(
      decide({ items: [SERTRALINE_ITEM], body: "Amoxicilina 500 mg 8/8h por 7 dias" }),
    );

    expect(rejection).toMatchObject({
      code: "CONTROLLED_PRESCRIPTION_INCOMPLETE",
      missing: ["STRUCTURED_ITEMS"],
    });
  });
});

describe("decidePrescriptionIssuance — safety and category of free text", () => {
  const PENICILLIN_ALLERGY = { substance: "Penicilina", severity: "SEVERE" };

  it("requires acknowledgement of a penicillin allergy for amoxicillin prescribed only in the body", () => {
    const decision = decide(
      {
        items: [],
        body: "Amoxicilina 500 mg, 1 cápsula de 8/8h por 7 dias",
        requestedCategory: "ANTIMICROBIAL",
      },
      { activeAllergies: [PENICILLIN_ALLERGY] },
    );

    expect(decision.outcome).toBe("SAFETY_ACK_REQUIRED");
    expect(decision.outcome === "SAFETY_ACK_REQUIRED" ? decision.alerts : []).toEqual([
      expect.objectContaining({
        kind: "ALLERGY_CROSS_REACTIVITY",
        severity: "CRITICAL",
        medicationName: "Amoxicilina 500 mg, 1 cápsula de 8/8h por 7 dias",
        conflictingWith: "Penicilina",
      }),
    ]);
  });

  it("issues the body-only amoxicillin once the doctor acknowledges the alert", () => {
    const request: PrescriptionIssuanceRequest = {
      items: [],
      body: "Amoxicilina 500 mg, 1 cápsula de 8/8h por 7 dias",
      requestedCategory: "ANTIMICROBIAL",
    };
    const first = decide(request, { activeAllergies: [PENICILLIN_ALLERGY] });
    const acknowledgedAlertIds =
      first.outcome === "SAFETY_ACK_REQUIRED" ? first.alerts.map((alert) => alert.id) : [];

    const decision = decide(
      {
        ...request,
        safetyOverride: {
          acknowledgedAlertIds,
          justification: "Teste de provocação negativo em 2025.",
        },
      },
      { activeAllergies: [PENICILLIN_ALLERGY] },
    );

    expect(decision).toMatchObject({ outcome: "ISSUE", category: "ANTIMICROBIAL" });
  });

  it("checks each line of the body on its own, so a later line cannot hide behind an earlier one", () => {
    const decision = decide(
      { items: [], body: "Repouso relativo.\nIbuprofeno 600 mg se dor" },
      { activeMedications: ["Varfarina 5 mg"] },
    );

    expect(decision.outcome === "SAFETY_ACK_REQUIRED" ? decision.alerts : []).toEqual([
      expect.objectContaining({
        kind: "DRUG_INTERACTION",
        severity: "CRITICAL",
        medicationName: "Ibuprofeno 600 mg se dor",
      }),
    ]);
  });

  it("requires acknowledgement for an interaction named in an item's instructions", () => {
    const decision = decide(
      { items: [{ ...DIPYRONE, instructions: "Se dor intensa, trocar por ibuprofeno 600 mg" }] },
      { activeMedications: ["Varfarina 5 mg"] },
    );

    expect(decision.outcome).toBe("SAFETY_ACK_REQUIRED");
  });

  it("rejects a body-only antimicrobial sent as SIMPLE", () => {
    const rejection = rejectionOf(
      decide({
        items: [],
        body: "Azitromicina 500 mg 1x ao dia por 3 dias",
        requestedCategory: "SIMPLE",
      }),
    );

    expect(rejection).toMatchObject({
      code: "PRESCRIPTION_CATEGORY_MISMATCH",
      derivedCategory: "ANTIMICROBIAL",
    });
  });

  it("rejects a simple item list sent as SIMPLE when the body adds an antimicrobial", () => {
    const rejection = rejectionOf(
      decide({ items: [DIPYRONE], body: "Cefalexina 500 mg de 6/6h", requestedCategory: "SIMPLE" }),
    );

    expect(rejection).toMatchObject({
      code: "PRESCRIPTION_CATEGORY_MISMATCH",
      derivedCategory: "ANTIMICROBIAL",
    });
  });

  it("does not flag shared posology text between items as duplicate therapy", () => {
    const decision = decide({
      items: [
        { ...DIPYRONE, dosage: "1 comprimido", frequency: "8/8h" },
        { medication: "Loratadina 10 mg (comprimido)", dosage: "1 comprimido", frequency: "8/8h" },
      ],
    });

    expect(decision).toMatchObject({
      outcome: "ISSUE",
      category: "SIMPLE",
      safetyReview: { alerts: [] },
    });
  });

  it("issues a body of plain orientations with no recognized medication as SIMPLE without alerts", () => {
    const decision = decide(
      { items: [DIPYRONE], body: "Hidratação oral abundante. Retornar se febre persistir." },
      { activeAllergies: [PENICILLIN_ALLERGY], activeMedications: ["Varfarina 5 mg"] },
    );

    expect(decision).toMatchObject({ outcome: "ISSUE", category: "SIMPLE" });
  });
});

describe("decidePrescriptionIssuance — antimicrobials typed outside the catalog (RDC 471/2021)", () => {
  it.each([
    "Amoxicilina 875mg + clavulanato 125mg comp",
    "Ceftriaxona 1 g (injetável)",
    "Ciprofloxacino 500 mg",
  ])("derives ANTIMICROBIAL for %s and rejects it as SIMPLE", (medication) => {
    const rejection = rejectionOf(decide({ items: [{ medication }], requestedCategory: "SIMPLE" }));

    expect(rejection).toMatchObject({
      code: "PRESCRIPTION_CATEGORY_MISMATCH",
      derivedCategory: "ANTIMICROBIAL",
    });
  });
});
