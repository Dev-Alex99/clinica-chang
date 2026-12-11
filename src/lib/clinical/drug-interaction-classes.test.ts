import { describe, expect, it } from "vitest";
import { evaluatePrescriptionSafety } from "./prescription-safety";

function interactionsOf(prescribed: readonly string[], active: readonly string[] = []) {
  return evaluatePrescriptionSafety({
    prescribedMedications: prescribed,
    activeAllergies: [],
    activeMedications: active,
  })
    .filter((alert) => alert.kind === "DRUG_INTERACTION")
    .map((alert) => ({ severity: alert.severity, title: alert.titlePt }));
}

const SEROTONIN = "Interação crítica: Risco de síndrome serotoninérgica";
const BLEEDING = "Interação crítica: Risco aumentado de sangramento";

describe("interaction classes completed from the cited source (ticket 21, I1/I11)", () => {
  it.each([
    ["Citalopram 20 mg", "ISRS"],
    ["Fluvoxamina 100 mg", "ISRS"],
    ["Venlafaxina 75 mg", "IRSN"],
    ["Desvenlafaxina 50 mg", "IRSN"],
    ["Duloxetina 60 mg", "IRSN"],
    ["Amitriptilina 25 mg", "tricíclico"],
    ["Nortriptilina 25 mg", "tricíclico"],
    ["Imipramina 25 mg", "tricíclico"],
    ["Clomipramina 25 mg", "tricíclico"],
  ])(
    "flags %s (%s) with tramadol and with linezolid as CRITICAL serotonin syndrome",
    (antidepressant) => {
      expect(interactionsOf([antidepressant, "Tramadol 50 mg"])).toContainEqual({
        severity: "CRITICAL",
        title: SEROTONIN,
      });
      expect(interactionsOf(["Linezolida 600 mg"], [antidepressant])).toContainEqual({
        severity: "CRITICAL",
        title: SEROTONIN,
      });
    },
  );

  it.each(["Tranilcipromina 10 mg", "Moclobemida 150 mg", "Selegilina 5 mg"])(
    "flags the MAOI %s with any serotonergic antidepressant or tramadol as CRITICAL",
    (maoi) => {
      for (const partner of [
        "Sertralina 50 mg",
        "Venlafaxina 75 mg",
        "Amitriptilina 25 mg",
        "Tramadol 50 mg",
      ]) {
        expect(interactionsOf([maoi, partner])).toContainEqual({
          severity: "CRITICAL",
          title: SEROTONIN,
        });
      }
    },
  );

  it("adds citalopram and fluvoxamine to the SSRI + NSAID bleeding warning", () => {
    expect(interactionsOf(["Citalopram 20 mg", "Ibuprofeno 600 mg"])).toContainEqual({
      severity: "WARNING",
      title: "Interação medicamentosa: Risco de sangramento gastrointestinal",
    });
  });

  it.each([
    "Enoxaparina 40 mg/0,4 mL",
    "Heparina sódica 5.000 UI/mL",
    "Dalteparina 5.000 UI",
    "Fondaparinux 2,5 mg",
  ])(
    "flags the parenteral anticoagulant %s with an NSAID or aspirin as CRITICAL bleeding",
    (heparin) => {
      expect(interactionsOf([heparin, "Diclofenaco 50 mg"])).toContainEqual({
        severity: "CRITICAL",
        title: BLEEDING,
      });
      expect(interactionsOf([heparin], ["AAS 100 mg"])).toContainEqual({
        severity: "CRITICAL",
        title: BLEEDING,
      });
    },
  );

  it("does not extend the antibiotic potentiation, an oral-anticoagulant effect, to heparins", () => {
    expect(interactionsOf(["Enoxaparina 40 mg/0,4 mL", "Amoxicilina 500 mg"])).toEqual([]);
  });

  it.each(["Dabigatrana 150 mg", "Edoxabana 60 mg"])(
    "treats the oral anticoagulant %s like rivaroxaban",
    (doac) => {
      expect(interactionsOf([doac, "Naproxeno 500 mg"])).toContainEqual({
        severity: "CRITICAL",
        title: BLEEDING,
      });
    },
  );
});
