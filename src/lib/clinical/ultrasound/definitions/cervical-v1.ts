import type { UltrasoundExamDefinition } from "../exam-definition";
import {
  LYMPH_NODE_GROUP,
  LYMPH_NODE_SOLBIATI_FORMULA,
  lymphNodeMeasurements,
} from "./lymph-nodes";

/**
 * Ultrassonografia Cervical, v1 (ticket 15): salivary glands, cervical lymph nodes and soft
 * tissues of the neck; the thyroid has its own exam. Up to ten lymph nodes with their axes and
 * Solbiati index (`lymph-nodes.ts`).
 *
 * Sources: AIUM Practice Parameter for the Performance of an Ultrasound Examination of the Head and
 * Neck; Solbiati L. et al., Radiology 1992 (L/S ratio); Rumack & Levine, Diagnostic Ultrasound,
 * 5th ed. (short axis usually < 1 cm; level II up to 1.0–1.2 cm). PENDING CLINICAL VALIDATION
 * (Dra. Adalfa): phrases, ranges and the cut-offs quoted in the phrases.
 */

export const CERVICAL_V1: UltrasoundExamDefinition = {
  key: "cervical",
  version: 1,
  namePt: "Ultrassonografia Cervical",
  applicableSex: null,
  clinicalValidation: "PENDING",
  normalImpressionPt: "Exame ultrassonográfico cervical dentro dos limites da normalidade.",
  regions: [
    {
      id: "parotid",
      labelPt: "Glândulas Parótidas",
      normalPhrasePt: "Glândulas parótidas de dimensões, contornos e ecotextura normais.",
      alternativePhrasesPt: [
        "Nódulo hipoecogênico, bem delimitado, com reforço acústico posterior, sugestivo de adenoma pleomórfico.",
        "Glândulas aumentadas e heterogêneas, com pequenas áreas hipoecogênicas, sugestivas de sialoadenite.",
      ],
    },
    {
      id: "submandibular",
      labelPt: "Glândulas Submandibulares",
      normalPhrasePt: "Glândulas submandibulares de dimensões, contornos e ecotextura normais.",
      alternativePhrasesPt: [
        "Imagem hiperecogênica com sombra acústica posterior no ducto submandibular, compatível com sialolitíase.",
      ],
    },
    {
      id: "lymph_nodes",
      labelPt: "Linfonodos Cervicais",
      normalPhrasePt:
        "Linfonodos cervicais de dimensões normais, forma alongada e hilo ecogênico preservado.",
      alternativePhrasesPt: [
        "Linfonodos de aspecto reacional, com hilo ecogênico preservado.",
        "Linfonodo arredondado (eixo curto acima de 1 cm), sem hilo ecogênico caracterizável, a esclarecer.",
      ],
    },
    {
      id: "soft_tissues",
      labelPt: "Partes Moles e Vasos Cervicais",
      normalPhrasePt:
        "Partes moles cervicais sem alterações. Vasos cervicais de trajeto e calibre habituais.",
      alternativePhrasesPt: [
        "Imagem cística anecogênica na linha média cervical, sugestiva de cisto do ducto tireoglosso.",
        "Imagem cística junto à borda anterior do músculo esternocleidomastoideo, sugestiva de cisto branquial.",
      ],
    },
  ],
  groups: [LYMPH_NODE_GROUP],
  measurements: lymphNodeMeasurements("lymph_nodes"),
  formulas: [LYMPH_NODE_SOLBIATI_FORMULA],
  calculators: [],
  classifications: [],
};
