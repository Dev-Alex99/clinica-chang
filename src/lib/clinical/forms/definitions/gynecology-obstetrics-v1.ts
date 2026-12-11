import {
  CERVICAL_SCREENING_RESULT_ANSWERS,
  CONTRACEPTIVE_METHOD_ANSWERS,
  CYCLE_REGULARITY_ANSWERS,
  MAMMOGRAPHY_BIRADS_ANSWERS,
} from "../../gynecology-history-codes";
import type { FormDefinition, Visibility } from "../form-definition";

/**
 * Ginecologia/Obstetrícia v1 (spec 04, D6): gyneco-obstetric history as `HISTORY` observations
 * preloaded in every consultation (OD5), the LMP with gestational age and due date by Naegele
 * (shown, never stored), current pregnancy and free text. Nothing applies to a male patient.
 * Full prenatal care (Caderneta da Gestante, SISPRENATAL) is out of scope. Clinical content pending
 * validation (Dra. Adalfa). Published: never edit it; a change is a new version.
 */

const NOT_MALE: Visibility = { sexes: ["FEMALE", "INTERSEX", "UNKNOWN"] };

export const GYNECOLOGY_OBSTETRICS_V1 = {
  key: "GINECOLOGIA_OBSTETRICIA",
  version: 1,
  sections: [
    {
      id: "history",
      titlePt: "Antecedentes ginecológicos e obstétricos",
      visibility: NOT_MALE,
      fields: [
        {
          kind: "quantity",
          id: "menarcheAge",
          labelPt: "Menarca (idade)",
          observationCode: "GYN_MENARCHE_AGE",
        },
        {
          kind: "quantity",
          id: "cycleInterval",
          labelPt: "Ciclo menstrual (intervalo)",
          observationCode: "GYN_CYCLE_INTERVAL",
        },
        {
          kind: "coded",
          id: "cycleRegularity",
          labelPt: "Padrão do ciclo",
          observationCode: "GYN_CYCLE_REGULARITY",
          options: CYCLE_REGULARITY_ANSWERS,
        },
        {
          kind: "quantity",
          id: "gravida",
          labelPt: "Gestações (G)",
          observationCode: "OB_GRAVIDA",
        },
        { kind: "quantity", id: "para", labelPt: "Partos (P)", observationCode: "OB_PARA" },
        {
          kind: "quantity",
          id: "abortions",
          labelPt: "Abortos (A)",
          observationCode: "OB_ABORTIONS",
        },
        {
          kind: "quantity",
          id: "cesareans",
          labelPt: "Cesáreas (C)",
          observationCode: "OB_CESAREANS",
        },
        {
          kind: "coded",
          id: "contraceptiveMethod",
          labelPt: "Método contraceptivo",
          observationCode: "GYN_CONTRACEPTIVE_METHOD",
          options: CONTRACEPTIVE_METHOD_ANSWERS,
        },
        {
          kind: "date",
          id: "lastCervicalScreeningDate",
          labelPt: "Último preventivo",
          observationCode: "GYN_LAST_CERVICAL_SCREENING_DATE",
        },
        {
          kind: "coded",
          id: "lastCervicalScreeningResult",
          labelPt: "Resultado do último preventivo",
          observationCode: "GYN_LAST_CERVICAL_SCREENING_RESULT",
          options: CERVICAL_SCREENING_RESULT_ANSWERS,
        },
        {
          kind: "date",
          id: "lastMammographyDate",
          labelPt: "Última mamografia",
          observationCode: "GYN_LAST_MAMMOGRAPHY_DATE",
        },
        {
          kind: "coded",
          id: "lastMammographyBirads",
          labelPt: "Resultado da última mamografia (BI-RADS)",
          observationCode: "GYN_LAST_MAMMOGRAPHY_BIRADS",
          options: MAMMOGRAPHY_BIRADS_ANSWERS,
        },
      ],
    },
    {
      id: "current",
      titlePt: "Consulta atual",
      visibility: NOT_MALE,
      fields: [
        { kind: "date", id: "lmp", labelPt: "DUM (data da última menstruação)" },
        {
          kind: "computed",
          id: "gestationalAgeByLmp",
          labelPt: "IG e DPP pela DUM (Naegele)",
          compute: "naegele_lmp",
          inputs: { lmp: "lmp" },
        },
        {
          kind: "coded",
          id: "currentPregnancy",
          labelPt: "Gestação atual",
          options: [
            { code: "YES", labelPt: "Sim" },
            { code: "NO", labelPt: "Não" },
          ],
        },
        {
          kind: "text",
          id: "physicalExam",
          labelPt: "Exame ginecológico e conduta",
          maxLength: 10000,
          copyForward: true,
          multiline: true,
          placeholderPt: "Exame das mamas, especular, toque, orientações...",
        },
      ],
    },
  ],
} as const satisfies FormDefinition<"GINECOLOGIA_OBSTETRICIA", 1>;
