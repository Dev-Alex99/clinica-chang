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
  it("copies nothing of a USG report into the exam-definition report (spec 04, D8)", () => {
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
    expect(sections).toEqual({ subjective: "Dor em hipocôndrio direito." });
  });

  it("copies the immunotherapy protocol without its next dose date", () => {
    const sections = extractCopyForwardSections(
      { ...EMPTY_SOAP, plan: "Manter anti-histamínico." },
      {
        specialty: "ALERGOLOGIA",
        schemaVersion: 1,
        triggers: ["Ácaros"],
        prickTestResults: [{ allergen: "D. pteronyssinus", whealMm: 8, positive: true }],
        immunotherapyProtocol: { vaccineName: "Ácaros mix", dose: "0,5 mL", batch: "L123", nextDoseDate: "2026-12-20" },
        anaphylaxisActionPlan: null,
      },
      "ALERGOLOGIA",
    );
    expect(sections).toEqual({
      plan: "Manter anti-histamínico.",
      triggers: ["Ácaros"],
      immunotherapyProtocol: { vaccineName: "Ácaros mix", dose: "0,5 mL", batch: "L123" },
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
