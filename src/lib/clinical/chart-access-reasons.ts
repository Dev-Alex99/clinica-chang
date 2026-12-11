/**
 * Why a professional opens a chart outside an assigned encounter (spec 03, D5). Pure: shared by
 * the database enum, the service schema and the reason dialog.
 */
export const CHART_ACCESS_REASONS = [
  "CONTINUITY_OF_CARE",
  "EXAM_RESULT_REVIEW",
  "PATIENT_REQUEST",
  "CARE_COORDINATION",
  "OTHER",
] as const;

export type ChartAccessReason = (typeof CHART_ACCESS_REASONS)[number];

export const CHART_ACCESS_REASON_LABELS: Readonly<Record<ChartAccessReason, string>> = {
  CONTINUITY_OF_CARE: "Continuidade do cuidado",
  EXAM_RESULT_REVIEW: "Revisão de resultado de exame",
  PATIENT_REQUEST: "Solicitação do paciente (relatório, receita, declaração)",
  CARE_COORDINATION: "Discussão de caso com a equipe",
  OTHER: "Outro (descrever)",
};

/** The longest free-text note a grant keeps; it is required with `OTHER`. */
export const CHART_ACCESS_NOTE_MAX_LENGTH = 200;

/** The error code of a 403 that the reason dialog answers. */
export const CHART_ACCESS_REASON_REQUIRED = "CHART_ACCESS_REASON_REQUIRED";
