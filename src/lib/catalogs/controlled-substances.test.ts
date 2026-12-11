import { describe, expect, it } from "vitest";
import { BR_MEDICATIONS_CATALOG } from "./br-clinical-catalogs";
import { CLASSIFICATIONS_PENDING_CLINICAL_VALIDATION } from "./controlled-substances";

/**
 * The Portaria SVS/MS nº 344/1998 classification of the catalog, pinned so that any change
 * is deliberate (spec 01, "Receitas de controle especial"). Entries marked "verificar" in the
 * spec are classified conservatively (blocked) until Dra. Adalfa validates them.
 */
const EXPECTED_CONTROLLED_CATALOG = {
  "med-sertralina-50": {
    list: "C1",
    requiredForm: "RECEITA_CONTROLE_ESPECIAL",
    substanceDcb: "sertralina",
  },
  "med-escitalopram-10": {
    list: "C1",
    requiredForm: "RECEITA_CONTROLE_ESPECIAL",
    substanceDcb: "escitalopram",
  },
  "med-fluoxetina-20": {
    list: "C1",
    requiredForm: "RECEITA_CONTROLE_ESPECIAL",
    substanceDcb: "fluoxetina",
  },
  "med-amitriptilina-25": {
    list: "C1",
    requiredForm: "RECEITA_CONTROLE_ESPECIAL",
    substanceDcb: "amitriptilina",
  },
  "med-venlafaxina-75": {
    list: "C1",
    requiredForm: "RECEITA_CONTROLE_ESPECIAL",
    substanceDcb: "venlafaxina",
  },
  "med-duloxetina-30": {
    list: "C1",
    requiredForm: "RECEITA_CONTROLE_ESPECIAL",
    substanceDcb: "duloxetina",
  },
  "med-trazodona-50": {
    list: "C1",
    requiredForm: "RECEITA_CONTROLE_ESPECIAL",
    substanceDcb: "trazodona",
  },
  "med-pregabalina-75": {
    list: "C1",
    requiredForm: "RECEITA_CONTROLE_ESPECIAL",
    substanceDcb: "pregabalina",
  },
  "med-gabapentina-300": {
    list: "C1",
    requiredForm: "RECEITA_CONTROLE_ESPECIAL",
    substanceDcb: "gabapentina",
  },
  "med-clonazepam-0-5": {
    list: "B1",
    requiredForm: "NOTIFICACAO_RECEITA_B",
    substanceDcb: "clonazepam",
  },
  "med-alprazolam-0-5": {
    list: "B1",
    requiredForm: "NOTIFICACAO_RECEITA_B",
    substanceDcb: "alprazolam",
  },
  "med-zolpidem-10": {
    list: "B1",
    requiredForm: "NOTIFICACAO_RECEITA_B",
    substanceDcb: "zolpidem",
  },
  "med-tramadol-50-caps": {
    list: "A2",
    requiredForm: "NOTIFICACAO_RECEITA_A",
    substanceDcb: "tramadol",
  },
  "med-paracetamol-codeina-500-30": {
    list: "A2",
    requiredForm: "NOTIFICACAO_RECEITA_A",
    substanceDcb: "codeína",
  },
} as const;

describe("Portaria 344 classification of the medication catalog", () => {
  it("classifies exactly the spec's controlled entries and leaves the rest of the catalog uncontrolled", () => {
    const controlledEntries = Object.fromEntries(
      BR_MEDICATIONS_CATALOG.filter((item) => item.controlled !== null).map((item) => [
        item.id,
        item.controlled,
      ]),
    );

    expect(controlledEntries).toEqual(EXPECTED_CONTROLLED_CATALOG);
  });

  it("flags the doubtful entries (tramadol, codeine with paracetamol, zolpidem) as pending clinical validation", () => {
    expect([...CLASSIFICATIONS_PENDING_CLINICAL_VALIDATION].sort()).toEqual([
      "med-paracetamol-codeina-500-30",
      "med-tramadol-50-caps",
      "med-zolpidem-10",
    ]);
  });

  it("defaults every printable controlled entry to a treatment duration within the 60-day limit", () => {
    const printable = BR_MEDICATIONS_CATALOG.filter(
      (item) => item.controlled?.requiredForm === "RECEITA_CONTROLE_ESPECIAL",
    );

    expect(printable.map((item) => item.defaultDuration)).toEqual(printable.map(() => "30 dias"));
  });
});
