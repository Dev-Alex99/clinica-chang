import type { UltrasoundExamDefinition } from "../exam-definition";
import { SOFT_TISSUE_LESION, ellipsoidDimensions, volumeFormula } from "./general-exam-measurements";

/**
 * Ultrassonografia de Partes Moles, v1 (ticket 15): skin and subcutaneous tissue, muscle planes
 * and up to ten focal lesions, each with three dimensions, its depth from the skin and its volume
 * (ellipsoid, L × W × D × 0.523). The examined region is named in the clinical indication.
 *
 * Sources: AIUM Practice Parameter for the Performance of a Musculoskeletal Ultrasound Examination
 * (soft-tissue masses: size in three planes, depth, relation to fascia, vascularity); Rumack &
 * Levine, Diagnostic Ultrasound, 5th ed. PENDING CLINICAL VALIDATION (Dra. Adalfa): phrases and
 * ranges.
 */

export const SOFT_TISSUE_V1: UltrasoundExamDefinition = {
  key: "soft_tissue",
  version: 1,
  namePt: "Ultrassonografia de Partes Moles",
  applicableSex: null,
  clinicalValidation: "PENDING",
  normalImpressionPt: "Exame ultrassonográfico de partes moles da região estudada dentro dos limites da normalidade.",
  regions: [
    {
      id: "skin_subcutaneous",
      labelPt: "Pele e Tecido Subcutâneo",
      normalPhrasePt: "Pele e tecido celular subcutâneo de espessura e ecotextura preservadas.",
      alternativePhrasesPt: [
        "Edema difuso do tecido celular subcutâneo.",
        "Coleção líquida no tecido subcutâneo, com debris.",
      ],
    },
    {
      id: "muscle_fascia",
      labelPt: "Planos Musculares e Fáscias",
      normalPhrasePt: "Planos musculares de arquitetura fibrilar preservada. Fáscias íntegras.",
      alternativePhrasesPt: [
        "Falha na parede abdominal, com protrusão de conteúdo à manobra de Valsalva, compatível com hérnia.",
        "Descontinuidade parcial de fibras musculares, com pequeno hematoma.",
      ],
    },
    {
      id: "lesions",
      labelPt: "Lesões Focais",
      normalPhrasePt: "Ausência de lesões focais, coleções ou massas na região estudada.",
      alternativePhrasesPt: [
        "Lesão ovalada, isoecogênica ao subcutâneo, com finas traves ecogênicas, sem fluxo ao Doppler, sugestiva de lipoma.",
        "Lesão anecogênica com reforço acústico posterior, em continuidade com a derme, sugestiva de cisto epidérmico.",
        "Lesão sólida hipoecogênica e vascularizada ao Doppler, a esclarecer.",
      ],
    },
  ],
  groups: [{ id: "lesion", itemLabelPt: "Lesão", maxItems: 10 }],
  measurements: [
    ...ellipsoidDimensions(SOFT_TISSUE_LESION, { idPrefix: "lesion", labelPt: null, qualifierPt: null, regionId: "lesions", groupId: "lesion" }),
    {
      id: "lesion_skin_distance",
      labelPt: "Profundidade em relação à pele",
      codeDisplayPt: "Lesão de partes moles — profundidade em relação à pele",
      observationCode: "USG_SOFT_TISSUE_LESION_SKIN_DISTANCE",
      ucum: "cm",
      decimals: 1,
      minPlausible: 0,
      maxPlausible: 20,
      qualifierPt: null,
      regionId: "lesions",
      groupId: "lesion",
    },
  ],
  formulas: [volumeFormula("lesion_volume", "Volume da lesão", "lesion", "lesion")],
  calculators: [],
  classifications: [],
};
