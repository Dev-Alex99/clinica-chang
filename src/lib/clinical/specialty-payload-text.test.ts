import { describe, expect, it } from "vitest";
import { convertedFormTextPtBr, specialtyPayloadLinesPtBr } from "./specialty-payload-text";

/** 10/12/2026 02:30 UTC is still 09/12/2026 in Bahia (UTC-3). */
const CONVERTED_AT = new Date("2026-12-10T02:30:00Z");

describe("convertedFormTextPtBr", () => {
  it("writes the filled Clínica Geral fields with pt-BR numbers, dated in America/Bahia", () => {
    expect(
      convertedFormTextPtBr(
        {
          specialty: "CLINICA_GERAL",
          schemaVersion: 1,
          vitals: {
            bpSystolic: 120,
            bpDiastolic: 80,
            heartRate: 72,
            temperatureC: 36.5,
            weightKg: 70.25,
          },
          physicalExam: "Abdome flácido, indolor.",
          followUpDays: 30,
        },
        CONVERTED_AT,
      ),
    ).toBe(
      [
        "Dados do formulário anterior (Clínica Geral), convertidos em 09/12/2026:",
        "Sinais vitais: PA 120/80 mmHg; FC 72 bpm; Temp. 36,5 °C; Peso 70,25 kg",
        "Exame físico: Abdome flácido, indolor.",
        "Retorno em: 30 dias",
      ].join("\n"),
    );
  });

  it("writes the prick test 2.0 control warnings and reads no negative behind a non-reactive histamine", () => {
    expect(
      specialtyPayloadLinesPtBr({
        specialty: "ALERGOLOGIA",
        schemaVersion: 2,
        values: {
          triggers: [],
          prickTest: {
            panelKey: "CUSTOM",
            antihistamineSuspended: "YES",
            positiveControlMm: 1,
            negativeControlMm: 0,
            results: [
              { allergen: "Látex", whealMm: 1, erythemaMm: null, interpretation: null },
              { allergen: "Gato", whealMm: 4, erythemaMm: null, interpretation: null },
            ],
          },
        },
      }),
    ).toEqual([
      "Prick test (Personalizado) — controle positivo 1 mm, controle negativo 0 mm",
      "Prick test — Controle positivo não reativo: resultados negativos não interpretáveis.",
      "Prick test — Látex: pápula 1 mm, não interpretável",
      "Prick test — Gato: pápula 4 mm, positivo",
    ]);
  });

  it("writes prick tests, triggers and the immunotherapy protocol of an Alergologia form", () => {
    expect(
      convertedFormTextPtBr(
        {
          specialty: "ALERGOLOGIA",
          schemaVersion: 1,
          triggers: ["Ácaros", "Pólen"],
          prickTestResults: [
            { allergen: "D. pteronyssinus", whealMm: 6.5, positive: true },
            { allergen: "Histamina", whealMm: 4, positive: true },
          ],
          immunotherapyProtocol: {
            vaccineName: "Ácaros 1:100",
            dose: "0,1 mL",
            nextDoseDate: "2027-01-05",
          },
          anaphylaxisActionPlan: null,
        },
        CONVERTED_AT,
      ),
    ).toBe(
      [
        "Dados do formulário anterior (Alergologia e Imunologia), convertidos em 09/12/2026:",
        "Desencadeantes: Ácaros, Pólen",
        "Prick test — D. pteronyssinus: pápula 6,5 mm, positivo",
        "Prick test — Histamina: pápula 4 mm, positivo",
        "Imunoterapia: vacina Ácaros 1:100, dose 0,1 mL, próxima dose 05/01/2027",
      ].join("\n"),
    );
  });

  it("returns null when the previous form had nothing filled", () => {
    expect(
      convertedFormTextPtBr(
        { specialty: "CLINICA_GERAL", schemaVersion: 1, vitals: {}, physicalExam: null },
        CONVERTED_AT,
      ),
    ).toBeNull();
  });
});
