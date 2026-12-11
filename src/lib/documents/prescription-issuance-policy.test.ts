import { describe, expect, it } from "vitest";
import { decidePrescriptionIssuance } from "./prescription-issuance-policy";
import type {
  PrescriptionIssuanceDecision,
  PrescriptionIssuanceFacts,
  PrescriptionIssuanceRequest,
} from "./prescription-issuance-policy";

const AMOXICILLIN = "Amoxicilina 500 mg (cápsula)";
const PENICILLIN_ALLERGY = { substance: "Penicilina", severity: "SEVERE" };
const JUSTIFICATION = "Dessensibilização realizada; benefício supera o risco.";

const FULL_ADDRESS = {
  street: "Rua das Flores",
  number: "10",
  neighborhood: "Centro",
  city: "Pau Brasil",
  uf: "BA",
};

function factsWith(overrides: Partial<PrescriptionIssuanceFacts> = {}): PrescriptionIssuanceFacts {
  return {
    activeAllergies: [],
    activeMedications: [],
    patientAddress: FULL_ADDRESS,
    clinicPhone: "(73) 3284-1234",
    ...overrides,
  };
}

function rx(medications: readonly string[]): PrescriptionIssuanceRequest {
  return { items: medications.map((medication) => ({ medication })) };
}

function alertIdsOf(decision: PrescriptionIssuanceDecision): string[] {
  return decision.outcome === "SAFETY_ACK_REQUIRED" ? decision.alerts.map((alert) => alert.id) : [];
}

describe("decidePrescriptionIssuance", () => {
  it("requires acknowledgement of a CRITICAL allergy alert and returns the current alerts", () => {
    const decision = decidePrescriptionIssuance(
      rx([AMOXICILLIN]),
      factsWith({ activeAllergies: [PENICILLIN_ALLERGY] }),
    );

    expect(decision.outcome).toBe("SAFETY_ACK_REQUIRED");
    if (decision.outcome !== "SAFETY_ACK_REQUIRED") {
      return;
    }
    expect(decision.alerts).toHaveLength(1);
    expect(decision.alerts[0]).toMatchObject({
      kind: "ALLERGY_CROSS_REACTIVITY",
      severity: "CRITICAL",
      medicationName: AMOXICILLIN,
      conflictingWith: "Penicilina",
    });
  });

  it("issues when the override acknowledges every CRITICAL alert, recording alerts and override in the review", () => {
    const facts = factsWith({ activeAllergies: [PENICILLIN_ALLERGY] });
    const criticalIds = alertIdsOf(decidePrescriptionIssuance(rx([AMOXICILLIN]), facts));

    const decision = decidePrescriptionIssuance(
      {
        ...rx([AMOXICILLIN]),
        safetyOverride: { acknowledgedAlertIds: criticalIds, justification: JUSTIFICATION },
      },
      facts,
    );

    expect(decision).toEqual({
      outcome: "ISSUE",
      category: "ANTIMICROBIAL",
      classifiedItems: [{ catalogId: "med-amoxicilina-500", controlled: null }],
      safetyReview: {
        alerts: [{ id: criticalIds[0], kind: "ALLERGY_CROSS_REACTIVITY", severity: "CRITICAL" }],
        override: { acknowledgedAlertIds: criticalIds, justification: JUSTIFICATION },
      },
      overriddenAlerts: [{ id: criticalIds[0], kind: "ALLERGY_CROSS_REACTIVITY", alertIndex: 0 }],
    });
  });

  it("rejects an override that does not cover a CRITICAL alert raised after it was written", () => {
    const before = factsWith({ activeAllergies: [PENICILLIN_ALLERGY] });
    const staleIds = alertIdsOf(decidePrescriptionIssuance(rx([AMOXICILLIN]), before));
    const after = factsWith({
      activeAllergies: [PENICILLIN_ALLERGY, { substance: "Amoxicilina", severity: "SEVERE" }],
    });

    const decision = decidePrescriptionIssuance(
      {
        ...rx([AMOXICILLIN]),
        safetyOverride: { acknowledgedAlertIds: staleIds, justification: JUSTIFICATION },
      },
      after,
    );

    expect(decision.outcome).toBe("SAFETY_ACK_REQUIRED");
    expect(alertIdsOf(decision)).toHaveLength(2);
    expect(alertIdsOf(decision)).toEqual(expect.arrayContaining(staleIds));
  });

  it("requires acknowledgement of a CRITICAL drug interaction with a continuous medication", () => {
    const decision = decidePrescriptionIssuance(
      rx(["Ibuprofeno 600 mg (comprimido)"]),
      factsWith({ activeMedications: ["Varfarina 5 mg"] }),
    );

    expect(decision.outcome).toBe("SAFETY_ACK_REQUIRED");
    if (decision.outcome !== "SAFETY_ACK_REQUIRED") {
      return;
    }
    expect(decision.alerts.map(({ kind, severity }) => ({ kind, severity }))).toEqual([
      { kind: "DRUG_INTERACTION", severity: "CRITICAL" },
    ]);
  });

  it("issues over a WARNING alone and records it in the review without an override", () => {
    const decision = decidePrescriptionIssuance(
      rx(["Espironolactona 25 mg (comprimido)"]),
      factsWith({ activeMedications: ["Losartana Potássica 50 mg (comprimido)"] }),
    );

    expect(decision.outcome).toBe("ISSUE");
    if (decision.outcome !== "ISSUE") {
      return;
    }
    expect(decision.overriddenAlerts).toEqual([]);
    expect(decision.safetyReview.override).toBeUndefined();
    expect(decision.safetyReview.alerts.map(({ kind, severity }) => ({ kind, severity }))).toEqual([
      { kind: "DRUG_INTERACTION", severity: "WARNING" },
    ]);
  });

  it("treats a pending patient-reported allergy as an allergy of unknown severity, marked unverified", () => {
    const decision = decidePrescriptionIssuance(
      rx(["Dipirona 500 mg (comprimido)"]),
      factsWith({
        activeAllergies: [{ substance: "Dipirona e pólen", severity: null, patientReported: true }],
      }),
    );

    expect(decision.outcome).toBe("SAFETY_ACK_REQUIRED");
    if (decision.outcome !== "SAFETY_ACK_REQUIRED") {
      return;
    }
    expect(decision.alerts).toHaveLength(1);
    expect(decision.alerts[0]).toMatchObject({
      kind: "ALLERGY_DIRECT",
      severity: "CRITICAL",
      conflictingWith: "Dipirona e pólen",
      titlePt:
        "Alergia direta registrada: Dipirona e pólen (relatada pelo paciente, não verificada)",
    });
  });

  it("keeps an alert unmarked when the same substance is also a recorded allergy", () => {
    const decision = decidePrescriptionIssuance(
      rx(["Dipirona 500 mg (comprimido)"]),
      factsWith({
        activeAllergies: [
          { substance: "Dipirona", severity: "SEVERE" },
          { substance: "Dipirona", severity: null, patientReported: true },
        ],
      }),
    );

    expect(
      decision.outcome === "SAFETY_ACK_REQUIRED"
        ? decision.alerts.map((alert) => alert.titlePt)
        : [],
    ).toEqual(["Alergia direta registrada: Dipirona"]);
  });
});

const C1_SERTRALINE = {
  list: "C1",
  requiredForm: "RECEITA_CONTROLE_ESPECIAL",
  substanceDcb: "sertralina",
};

const SERTRALINE_ITEM = {
  medication: "Cloridrato de Sertralina 50 mg (comprimido)",
  catalogId: "med-sertralina-50",
  quantity: "1 caixa (30 comprimidos)",
  duration: "30 dias",
};

function rejectionOf(decision: PrescriptionIssuanceDecision) {
  if (decision.outcome !== "REJECT") {
    throw new Error(`Expected a rejection, got ${decision.outcome}`);
  }
  return decision.rejection;
}

describe("decidePrescriptionIssuance — Portaria SVS/MS nº 344/1998", () => {
  it("issues a C1 catalog item as a Receita de Controle Especial and snapshots its classification", () => {
    const decision = decidePrescriptionIssuance({ items: [SERTRALINE_ITEM] }, factsWith());

    expect(decision).toMatchObject({
      outcome: "ISSUE",
      category: "CONTROLLED_SPECIAL",
      classifiedItems: [{ catalogId: "med-sertralina-50", controlled: C1_SERTRALINE }],
    });
  });

  it("blocks a B1 benzodiazepine with the pt-BR message naming the medication, list and required form", () => {
    const rejection = rejectionOf(
      decidePrescriptionIssuance(
        {
          items: [
            { medication: "Clonazepam 0,5 mg", quantity: "30 comprimidos", duration: "30 dias" },
          ],
        },
        factsWith(),
      ),
    );

    expect(rejection).toEqual({
      code: "CONTROLLED_PRESCRIPTION_FORM_REQUIRED",
      message:
        "Clonazepam 0,5 mg pertence à lista B1 da Portaria SVS/MS nº 344/1998 e exige Notificação de Receita B, em talonário numerado fornecido pela Vigilância Sanitária. O sistema não pode emitir esta receita. Preencha a notificação no talonário e registre o medicamento na lista de medicações do paciente.",
      blockedItems: [
        {
          itemIndex: 0,
          medication: "Clonazepam 0,5 mg",
          list: "B1",
          requiredForm: "NOTIFICACAO_RECEITA_B",
        },
      ],
    });
  });

  it.each([
    ["clonazepam 2 mg", "B1", "NOTIFICACAO_RECEITA_B"],
    ["Cloridrato de Tramadol 50 mg (cápsula)", "A2", "NOTIFICACAO_RECEITA_A"],
    ["Paracetamol 500 mg + Fosfato de Codeína 30 mg", "A2", "NOTIFICACAO_RECEITA_A"],
    ["Hemitartarato de Zolpidem 10 mg (comprimido)", "B1", "NOTIFICACAO_RECEITA_B"],
    ["Isotretinoína 20 mg", "C2", "NOTIFICACAO_RECEITA_ESPECIAL_RETINOIDES"],
  ])("blocks %s (list %s, %s)", (medication, list, requiredForm) => {
    const rejection = rejectionOf(decidePrescriptionIssuance(rx([medication]), factsWith()));

    expect(rejection.code).toBe("CONTROLLED_PRESCRIPTION_FORM_REQUIRED");
    expect(
      rejection.code === "CONTROLLED_PRESCRIPTION_FORM_REQUIRED" && rejection.blockedItems,
    ).toEqual([{ itemIndex: 0, medication, list, requiredForm }]);
  });

  it("does not treat a brand name (Rivotril) as a controlled substance: it stays unclassified", () => {
    const decision = decidePrescriptionIssuance(rx(["Rivotril 2 mg"]), factsWith());

    expect(decision).toMatchObject({
      outcome: "ISSUE",
      category: "SIMPLE",
      classifiedItems: [{ catalogId: null, controlled: null }],
    });
  });

  it("classifies by the strictest evidence when a catalog id is sent with edited text", () => {
    const rejection = rejectionOf(
      decidePrescriptionIssuance(
        { items: [{ ...SERTRALINE_ITEM, medication: "Clonazepam 2 mg" }] },
        factsWith(),
      ),
    );

    expect(rejection.code).toBe("CONTROLLED_PRESCRIPTION_FORM_REQUIRED");
  });

  it("blocks a controlled drug written only in the free-text body of a prescription without items", () => {
    const rejection = rejectionOf(
      decidePrescriptionIssuance(
        { items: [], body: "Alprazolam 0,5 mg, 1 comprimido à noite." },
        factsWith(),
      ),
    );

    expect(rejection.code).toBe("CONTROLLED_PRESCRIPTION_FORM_REQUIRED");
  });

  it("rejects an antimicrobial sent as SIMPLE", () => {
    const rejection = rejectionOf(
      decidePrescriptionIssuance(
        { ...rx([AMOXICILLIN]), requestedCategory: "SIMPLE" },
        factsWith(),
      ),
    );

    expect(rejection).toEqual({
      code: "PRESCRIPTION_CATEGORY_MISMATCH",
      derivedCategory: "ANTIMICROBIAL",
      message:
        "Esta receita contém antimicrobiano e deve ser emitida como Receituário de Antimicrobianos (2 vias — RDC ANVISA nº 471/2021).",
    });
  });

  it("rejects a controlled item sent as SIMPLE, and a Controle Especial without controlled items", () => {
    expect(
      rejectionOf(
        decidePrescriptionIssuance(
          { items: [SERTRALINE_ITEM], requestedCategory: "SIMPLE" },
          factsWith(),
        ),
      ).code,
    ).toBe("PRESCRIPTION_CATEGORY_MISMATCH");
    expect(
      rejectionOf(
        decidePrescriptionIssuance(
          { ...rx(["Loratadina 10 mg (comprimido)"]), requestedCategory: "CONTROLLED_SPECIAL" },
          factsWith(),
        ),
      ).code,
    ).toBe("PRESCRIPTION_CATEGORY_MISMATCH");
  });

  it("accepts the doctor's ANTIMICROBIAL choice for an antimicrobial typed outside the catalog", () => {
    const decision = decidePrescriptionIssuance(
      { ...rx(["Ceftriaxona 1 g (injetável)"]), requestedCategory: "ANTIMICROBIAL" },
      factsWith(),
    );

    expect(decision).toMatchObject({ outcome: "ISSUE", category: "ANTIMICROBIAL" });
  });

  it("rejects mixing a controlled item with others and returns the groups to split into", () => {
    const rejection = rejectionOf(
      decidePrescriptionIssuance(
        {
          items: [
            SERTRALINE_ITEM,
            { medication: "Dipirona Sódica 500 mg (comprimido)" },
            { medication: AMOXICILLIN },
          ],
        },
        factsWith(),
      ),
    );

    expect(rejection).toEqual({
      code: "PRESCRIPTION_CATEGORY_MIXED",
      message:
        "Medicamentos de controle especial não podem ser emitidos na mesma receita que outros medicamentos. Separe em receitas distintas.",
      groups: [
        { category: "CONTROLLED_SPECIAL", itemIndexes: [0] },
        { category: "ANTIMICROBIAL", itemIndexes: [1, 2] },
      ],
    });
  });

  it("requires the patient's full address and the clinic phone, naming what is missing", () => {
    const rejection = rejectionOf(
      decidePrescriptionIssuance(
        { items: [SERTRALINE_ITEM] },
        factsWith({
          patientAddress: { ...FULL_ADDRESS, number: " ", neighborhood: null },
          clinicPhone: null,
        }),
      ),
    );

    expect(rejection).toEqual({
      code: "CONTROLLED_PRESCRIPTION_INCOMPLETE",
      missing: ["PATIENT_ADDRESS", "CLINIC_PHONE"],
      message:
        "A Receita de Controle Especial exige o endereço completo do paciente (logradouro, número, bairro, cidade e UF) e o telefone da clínica (configure em Administração). Complete os dados para emitir.",
    });
    expect(
      rejectionOf(
        decidePrescriptionIssuance({ items: [SERTRALINE_ITEM] }, factsWith({ clinicPhone: "" })),
      ),
    ).toMatchObject({ missing: ["CLINIC_PHONE"] });
  });

  it("requires the quantity and a treatment duration on every controlled item", () => {
    const rejection = rejectionOf(
      decidePrescriptionIssuance(
        { items: [{ ...SERTRALINE_ITEM, quantity: undefined, duration: "Uso contínuo" }] },
        factsWith(),
      ),
    );

    expect(rejection).toMatchObject({
      code: "CONTROLLED_PRESCRIPTION_INCOMPLETE",
      missing: ["ITEM_QUANTITY", "ITEM_DURATION"],
    });
  });

  it.each([
    ["60 dias", "ISSUE"],
    ["8 semanas", "ISSUE"],
    ["2 meses", "ISSUE"],
    ["61 dias", "REJECT"],
    ["9 semanas", "REJECT"],
    ["3 meses", "REJECT"],
  ])("enforces the 60-day treatment limit (%s → %s)", (duration, outcome) => {
    const decision = decidePrescriptionIssuance(
      { items: [{ ...SERTRALINE_ITEM, duration }] },
      factsWith(),
    );

    expect(decision.outcome).toBe(outcome);
    if (decision.outcome === "REJECT") {
      expect(decision.rejection).toEqual({
        code: "CONTROLLED_TREATMENT_LIMIT_EXCEEDED",
        message: `A Receita de Controle Especial permite no máximo 60 dias de tratamento (Portaria SVS/MS nº 344/1998). Ajuste a duração de: Cloridrato de Sertralina 50 mg (comprimido) (${duration}).`,
      });
    }
  });
});
