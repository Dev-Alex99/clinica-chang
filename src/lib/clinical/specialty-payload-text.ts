import type { SpecialtyPayload } from "./clinical-schemas";
import { measuredPrickResults, prickResultInterpretation } from "./prick-test";
import type { PrickInterpretation, PrickTest } from "./prick-test";
import { PRICK_TEST_PANELS } from "./prick-test-panels";
import { MEDICAL_FORM_KEY_LABELS } from "./specialty-form-key";

/**
 * The filled fields of a structured specialty form as readable pt-BR lines, so that a form
 * conversion can keep them in the SOAP text instead of discarding them.
 */

const NUMBER_PT_BR = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 2 });

const DATE_PT_BR = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Bahia",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
});

function hasText(value: string | null | undefined): value is string {
  return value !== null && value !== undefined && value.trim().length > 0;
}

function labelled(label: string, value: string | null | undefined): string[] {
  return hasText(value) ? [`${label}: ${value.trim()}`] : [];
}

function hasNumber(value: number | null | undefined): value is number {
  return value !== null && value !== undefined;
}

function isoDatePtBr(isoDate: string): string {
  const [year, month, day] = isoDate.split("-");
  return `${day ?? ""}/${month ?? ""}/${year ?? ""}`;
}

function generalLines(payload: Extract<SpecialtyPayload, { specialty: "CLINICA_GERAL" }>): string[] {
  const vitals = payload.vitals ?? {};
  const measures: string[] = [];
  if (hasNumber(vitals.bpSystolic) || hasNumber(vitals.bpDiastolic)) {
    measures.push(`PA ${vitals.bpSystolic ?? "?"}/${vitals.bpDiastolic ?? "?"} mmHg`);
  }
  const measure = (label: string, value: number | null | undefined, unit: string): void => {
    if (hasNumber(value)) {
      measures.push(`${label} ${NUMBER_PT_BR.format(value)} ${unit}`);
    }
  };
  measure("FC", vitals.heartRate, "bpm");
  measure("Temp.", vitals.temperatureC, "°C");
  measure("SpO2", vitals.spo2, "%");
  measure("Peso", vitals.weightKg, "kg");
  measure("Altura", vitals.heightCm, "cm");
  return [
    ...(measures.length > 0 ? [`Sinais vitais: ${measures.join("; ")}`] : []),
    ...labelled("Exame físico", payload.physicalExam),
    ...(hasNumber(payload.followUpDays) ? [`Retorno em: ${payload.followUpDays} dias`] : []),
  ];
}

const PRICK_INTERPRETATION_PT: Readonly<Record<PrickInterpretation, string>> = {
  POSITIVE: "positivo",
  NEGATIVE: "negativo",
  EQUIVOCAL: "duvidoso",
};

function prickTestLines(prickTest: PrickTest | null): string[] {
  const measured = measuredPrickResults(prickTest);
  if (prickTest === null || measured.length === 0) {
    return [];
  }
  const control = (value: number | null): string => (value === null ? "?" : `${NUMBER_PT_BR.format(value)} mm`);
  return [
    `Prick test (${PRICK_TEST_PANELS[prickTest.panelKey].labelPt}) — controle positivo ${control(prickTest.positiveControlMm)}, controle negativo ${control(prickTest.negativeControlMm)}`,
    ...measured.map((result) => {
      const interpretation = prickResultInterpretation(result, prickTest.negativeControlMm);
      return [
        `Prick test — ${result.allergen}: pápula ${control(result.whealMm)}`,
        ...(result.erythemaMm === null ? [] : [`eritema ${control(result.erythemaMm)}`]),
        ...(interpretation === null ? [] : [PRICK_INTERPRETATION_PT[interpretation]]),
      ].join(", ");
    }),
  ];
}

function allergyLines(payload: Extract<SpecialtyPayload, { specialty: "ALERGOLOGIA" }>): string[] {
  const fields = payload.schemaVersion === 1 ? payload : payload.values;
  const protocol = fields.immunotherapyProtocol;
  const protocolParts =
    protocol === null || protocol === undefined
      ? []
      : [
          `vacina ${protocol.vaccineName}`,
          `dose ${protocol.dose}`,
          ...(hasText(protocol.batch) ? [`lote ${protocol.batch}`] : []),
          ...(hasText(protocol.nextDoseDate) ? [`próxima dose ${isoDatePtBr(protocol.nextDoseDate)}`] : []),
          ...(hasNumber(protocol.observationMinutes) ? [`observação ${protocol.observationMinutes} min`] : []),
        ];
  return [
    ...(fields.triggers.length > 0 ? [`Desencadeantes: ${fields.triggers.join(", ")}`] : []),
    ...(payload.schemaVersion === 1
      ? payload.prickTestResults.map(
          (result) =>
            `Prick test — ${result.allergen}: pápula ${NUMBER_PT_BR.format(result.whealMm)} mm, ${result.positive ? "positivo" : "negativo"}`,
        )
      : prickTestLines(payload.values.prickTest)),
    ...(protocolParts.length > 0 ? [`Imunoterapia: ${protocolParts.join(", ")}`] : []),
    ...labelled("Plano de ação para anafilaxia", fields.anaphylaxisActionPlan),
  ];
}

function ultrasoundLines(payload: Extract<SpecialtyPayload, { specialty: "ULTRASSONOGRAFIA" }>): string[] {
  return [
    ...labelled("Tipo de exame", payload.examType),
    ...labelled("Indicação clínica", payload.clinicalIndication),
    ...labelled("Equipamento", payload.equipment),
    ...labelled("Transdutor", payload.probe),
    ...payload.findingsByRegion.map((finding) => `Achados — ${finding.region}: ${finding.description}`),
    ...labelled("Conclusão", payload.conclusion),
    ...labelled("Recomendações", payload.recommendations),
  ];
}

export function specialtyPayloadLinesPtBr(payload: SpecialtyPayload): string[] {
  switch (payload.specialty) {
    case "CLINICA_GERAL":
      return generalLines(payload);
    case "ALERGOLOGIA":
      return allergyLines(payload);
    case "ULTRASSONOGRAFIA":
      return ultrasoundLines(payload);
  }
}

/**
 * The block a form conversion appends to the Objetivo, headed with the form it came from
 * and the conversion date (America/Bahia); `null` when the form had nothing filled.
 */
export function convertedFormTextPtBr(payload: SpecialtyPayload, convertedAt: Date): string | null {
  const lines = specialtyPayloadLinesPtBr(payload);
  if (lines.length === 0) {
    return null;
  }
  const header = `Dados do formulário anterior (${MEDICAL_FORM_KEY_LABELS[payload.specialty]}), convertidos em ${DATE_PT_BR.format(convertedAt)}:`;
  return [header, ...lines].join("\n");
}
