import { describe, expect, it } from "vitest";
import { prescriptionItemFromRecord } from "./prescription-draft";

describe("prescriptionItemFromRecord", () => {
  it("turns a free-text route and duration it understands into structured values", () => {
    expect(
      prescriptionItemFromRecord({
        medication: "Amoxicilina 500 mg",
        route: "Via Oral",
        duration: "7 dias",
      }),
    ).toEqual({
      medication: "Amoxicilina 500 mg",
      route: "ORAL",
      duration: { kind: "DAYS", days: 7 },
      addToActiveMedications: true,
    });
  });

  it("keeps a route and duration it cannot read in the item's instructions instead of dropping them (review N11)", () => {
    expect(
      prescriptionItemFromRecord({
        medication: "Insulina NPH",
        route: "Bomba de infusão",
        duration: "até a próxima consulta",
        instructions: "Ajustar conforme glicemia.",
      }),
    ).toEqual({
      medication: "Insulina NPH",
      instructions:
        "Ajustar conforme glicemia. Via: Bomba de infusão. Duração: até a próxima consulta.",
      addToActiveMedications: true,
    });
  });

  it("writes the unread text as the instructions when the item had none", () => {
    expect(
      prescriptionItemFromRecord({
        medication: "Insulina NPH",
        duration: "até a próxima consulta",
      }),
    ).toEqual({
      medication: "Insulina NPH",
      instructions: "Duração: até a próxima consulta.",
      addToActiveMedications: true,
    });
  });
});
