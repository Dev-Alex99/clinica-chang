import { allergyV1LinesPtBr } from "./allergy-payload-text";
import type { SpecialtyPayload } from "./clinical-schemas";
import { hasNumber, labelled, NUMBER_PT_BR } from "./payload-text-format";
import { MEDICAL_FORM_KEY_LABELS } from "./specialty-form-key";
import { isVersionedPayload, versionedPayloadContent } from "./versioned-payload";

/**
 * The filled fields of a structured specialty form as readable pt-BR lines, so that a form
 * conversion can keep them in the SOAP text instead of discarding them.
 */

const DATE_PT_BR = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Bahia",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
});

function generalLines(
  payload: Extract<SpecialtyPayload, { specialty: "CLINICA_GERAL"; schemaVersion: 1 }>,
): string[] {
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

function ultrasoundLines(
  payload: Extract<SpecialtyPayload, { specialty: "ULTRASSONOGRAFIA"; schemaVersion: 1 }>,
): string[] {
  return [
    ...labelled("Tipo de exame", payload.examType),
    ...labelled("Indicação clínica", payload.clinicalIndication),
    ...labelled("Equipamento", payload.equipment),
    ...labelled("Transdutor", payload.probe),
    ...payload.findingsByRegion.map(
      (finding) => `Achados — ${finding.region}: ${finding.description}`,
    ),
    ...labelled("Conclusão", payload.conclusion),
    ...labelled("Recomendações", payload.recommendations),
  ];
}

export function specialtyPayloadLinesPtBr(payload: SpecialtyPayload): string[] {
  if (isVersionedPayload(payload)) {
    return versionedPayloadContent(payload).linesPtBr();
  }
  switch (payload.specialty) {
    case "CLINICA_GERAL":
      return generalLines(payload);
    case "ALERGOLOGIA":
      return allergyV1LinesPtBr(payload);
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
