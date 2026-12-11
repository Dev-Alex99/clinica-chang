import type { FormDefinition } from "../form-definition";

/**
 * Clínica Geral v2 (spec 04, D5): the v1 fields on the form engine. The vital signs live in the
 * record's "Sinais vitais" section (spec 03, D2), so the form has no `vitals`. Published: never
 * edit it; a change is a new version.
 */
export const GENERAL_MEDICINE_V2 = {
  key: "CLINICA_GERAL",
  version: 2,
  sections: [
    {
      id: "general",
      titlePt: "Clínica Geral",
      fields: [
        {
          kind: "quantity",
          id: "followUpDays",
          labelPt: "Retorno (dias)",
          unit: "dias",
          min: 0,
          max: 3650,
          decimals: 0,
        },
        {
          kind: "text",
          id: "physicalExam",
          labelPt: "Exame Físico Detalhado",
          maxLength: 10000,
          copyForward: true,
          multiline: true,
          placeholderPt:
            "Descreva o exame físico geral e segmentar (ACV, AR, abdome, extremidades)...",
        },
      ],
    },
  ],
} as const satisfies FormDefinition<"CLINICA_GERAL", 2>;
