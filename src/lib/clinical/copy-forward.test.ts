import { describe, expect, it } from "vitest";
import { extractCopyForwardSections } from "./copy-forward";

const EMPTY_SOAP = {
  subjective: null,
  objective: null,
  assessment: null,
  plan: null,
  primaryCid10Code: null,
  secondaryCid10Codes: [],
};

describe("extractCopyForwardSections (spec 03, D7)", () => {
  it("copies only the equipment of a USG v2 report: the rest is chosen per exam (spec 04, D8; review N30)", () => {
    const sections = extractCopyForwardSections(
      EMPTY_SOAP,
      {
        specialty: "ULTRASSONOGRAFIA",
        schemaVersion: 2,
        values: {
          examTemplateKey: "thyroid",
          examTemplateVersion: 1,
          clinicalIndication: "Nódulo palpável.",
          equipment: "GE Logiq P9, linear 12 MHz",
          findingsByRegion: { right_lobe: "Nódulo sólido." },
          groupItems: {},
          measurements: [],
          classifications: [],
          impression: "Nódulo TR4.",
        },
      },
      "ULTRASSONOGRAFIA",
    );
    expect(sections).toEqual({ equipment: "GE Logiq P9, linear 12 MHz" });
  });

  it("copies the equipment of a USG v1 report into the exam-definition report, nothing else of it (review N30)", () => {
    const sections = extractCopyForwardSections(
      { ...EMPTY_SOAP, subjective: "Dor em hipocôndrio direito." },
      {
        specialty: "ULTRASSONOGRAFIA",
        schemaVersion: 1,
        examType: "USG de abdome total",
        clinicalIndication: "Dor abdominal",
        equipment: "GE Logiq P9",
        probe: "Convexa 3,5 MHz",
        findingsByRegion: [{ region: "Fígado", description: "Esteatose leve." }],
        conclusion: "Esteatose hepática grau I.",
        recommendations: null,
      },
      "ULTRASSONOGRAFIA",
    );
    expect(sections).toEqual({
      subjective: "Dor em hipocôndrio direito.",
      equipment: "GE Logiq P9",
    });
  });

  // Spec 04, D7: courses and the anaphylaxis plan document replace those v1 fields.
  it("copies only the triggers of an Alergologia source, never its immunotherapy protocol or anaphylaxis plan", () => {
    const sections = extractCopyForwardSections(
      { ...EMPTY_SOAP, plan: "Manter anti-histamínico." },
      {
        specialty: "ALERGOLOGIA",
        schemaVersion: 1,
        triggers: ["Ácaros"],
        prickTestResults: [{ allergen: "D. pteronyssinus", whealMm: 8, positive: true }],
        immunotherapyProtocol: {
          vaccineName: "Ácaros mix",
          dose: "0,5 mL",
          batch: "L123",
          nextDoseDate: "2026-12-20",
        },
        anaphylaxisActionPlan: "Adrenalina IM.",
      },
      "ALERGOLOGIA",
    );
    expect(sections).toEqual({
      plan: "Manter anti-histamínico.",
      triggers: ["Ácaros"],
    });
  });

  it("offers only the SOAP sections when the source is of another form", () => {
    const sections = extractCopyForwardSections(
      { ...EMPTY_SOAP, assessment: "Rinite alérgica.", primaryCid10Code: "J30.4" },
      { specialty: "CLINICA_GERAL", schemaVersion: 1, physicalExam: "Cornetos pálidos." },
      "ALERGOLOGIA",
    );
    expect(sections).toEqual({
      assessment: { text: "Rinite alérgica.", primaryCid10Code: "J30.4", secondaryCid10Codes: [] },
    });
  });
});
