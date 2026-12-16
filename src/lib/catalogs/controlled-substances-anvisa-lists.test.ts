import { describe, expect, it } from "vitest";
import { classifyPrescribedMedication } from "./medication-classification";

/**
 * Substances typed outside the catalog, classified from the consolidated Anexo I of the
 * Portaria SVS/MS nº 344/1998 published with RDC Anvisa nº 999 of 24/11/2025 (DOU 26/11/2025,
 * https://www.gov.br/anvisa/pt-br/assuntos/medicamentos/controlados/RDC9992025.pdf). Before the
 * 2026-12-16 audit these were "unrecognized": the doctor saw a warning, but the drug could be
 * printed on a simple prescription that a pharmacy must refuse.
 */

function classificationOf(medication: string) {
  const { controlled } = classifyPrescribedMedication(medication);
  return controlled === null
    ? null
    : { list: controlled.list, requiredForm: controlled.requiredForm };
}

describe("Portaria 344 classification of substances typed outside the catalog (RDC 999/2025)", () => {
  it.each([
    "Ácido Valproico 250 mg",
    "Divalproato de Sódio 500 mg",
    "Fenitoína 100 mg",
    "Oxcarbazepina 300 mg",
    "Levetiracetam 500 mg",
    "Carbonato de Lítio 300 mg",
    "Aripiprazol 10 mg",
    "Clozapina 100 mg",
    "Desvenlafaxina 50 mg",
    "Fluvoxamina 100 mg",
    "Vortioxetina 10 mg",
    "Biperideno 2 mg",
    "Pramipexol 0,25 mg",
    "Donepezila 10 mg",
    "Memantina 10 mg",
    "Naltrexona 50 mg",
    "Atomoxetina 40 mg",
    "Moclobemida 150 mg",
  ])("routes %s (list C1) to a Receita de Controle Especial", (medication) => {
    expect(classificationOf(medication)).toEqual({
      list: "C1",
      requiredForm: "RECEITA_CONTROLE_ESPECIAL",
    });
  });

  it.each([
    "Clobazam 10 mg",
    "Cloxazolam 2 mg",
    "Clordiazepóxido 10 mg",
    "Zopiclona 7,5 mg",
    "Eszopiclona 3 mg",
    "Modafinila 200 mg",
    "Triexifenidil 2 mg",
  ])("blocks %s (list B1), which needs a Notificação de Receita B", (medication) => {
    expect(classificationOf(medication)).toEqual({
      list: "B1",
      requiredForm: "NOTIFICACAO_RECEITA_B",
    });
  });

  // Lista B1, adendos 2 and 9: fenobarbital and perampanel go on a Receita de Controle Especial.
  it.each(["Fenobarbital 100 mg", "Perampanel 4 mg"])(
    "routes %s (list B1, adendo) to a Receita de Controle Especial",
    (medication) => {
      expect(classificationOf(medication)).toEqual({
        list: "B1",
        requiredForm: "RECEITA_CONTROLE_ESPECIAL",
      });
    },
  );

  it.each([
    ["Tapentadol 50 mg", "A1"],
    ["Buprenorfina 5 mcg/h", "A1"],
    ["Lisdexanfetamina 30 mg", "A3"],
  ])("blocks %s (list %s), which needs a Notificação de Receita A", (medication, list) => {
    expect(classificationOf(medication)).toEqual({ list, requiredForm: "NOTIFICACAO_RECEITA_A" });
  });

  it.each(["Anfepramona 75 mg", "Femproporex 25 mg"])(
    "blocks %s (list B2), which needs a Notificação de Receita B2",
    (medication) => {
      expect(classificationOf(medication)).toEqual({
        list: "B2",
        requiredForm: "NOTIFICACAO_RECEITA_B2",
      });
    },
  );

  it("routes metiltestosterona (list C5) to a Receita de Controle Especial", () => {
    expect(classificationOf("Metiltestosterona 10 mg")).toEqual({
      list: "C5",
      requiredForm: "RECEITA_CONTROLE_ESPECIAL",
    });
  });

  // Lista B1, adendo 16 (RDC 999/2025): carisoprodol is sold under prescription without retention.
  it("leaves carisoprodol uncontrolled", () => {
    expect(classificationOf("Carisoprodol 125 mg + Diclofenaco 50 mg")).toBeNull();
  });
});
