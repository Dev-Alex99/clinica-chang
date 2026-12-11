import type { UltrasoundExamDefinition } from "../exam-definition";

/**
 * Ultrassonografia de Abdome Total, v1: the "Abdome Total" quick template of before spec 04 as
 * data, with the spleen and kidney lengths. Pending clinical validation (Dra. Adalfa): phrases and
 * plausible ranges.
 */

function kidneyLength(side: "right" | "left") {
  const sidePt = side === "right" ? "direito" : "esquerdo";
  return {
    id: `${side}_kidney_length`,
    labelPt: `Rim ${sidePt} — comprimento`,
    codeDisplayPt: "Rim — comprimento",
    observationCode: "USG_KIDNEY_LENGTH",
    ucum: "cm",
    decimals: 1,
    minPlausible: 2,
    maxPlausible: 20,
    qualifierPt: `Rim ${sidePt}`,
    regionId: "kidneys_bladder",
    groupId: null,
  };
}

export const ABDOMEN_TOTAL_V1: UltrasoundExamDefinition = {
  key: "abdomen_total",
  version: 1,
  namePt: "Ultrassonografia de Abdome Total",
  applicableSex: null,
  clinicalValidation: "PENDING",
  normalImpressionPt: "Exame ultrassonográfico do abdome total dentro dos limites da normalidade.",
  regions: [
    {
      id: "liver",
      labelPt: "Fígado",
      normalPhrasePt:
        "Dimensões normais, contornos regulares e ecotextura homogênea, sem lesões focais.",
      alternativePhrasesPt: [
        "Aumento difuso da ecogenicidade do parênquima, compatível com esteatose hepática.",
        "Hepatomegalia, com ecotextura homogênea.",
      ],
    },
    {
      id: "gallbladder",
      labelPt: "Vesícula Biliar",
      normalPhrasePt:
        "Normodistendida, paredes finas e regulares, conteúdo anecogênico, sem cálculos.",
      alternativePhrasesPt: [
        "Imagens hiperecogênicas móveis com sombra acústica posterior, compatíveis com colelitíase.",
        "Ausente (status pós-colecistectomia).",
      ],
    },
    {
      id: "pancreas_spleen",
      labelPt: "Pâncreas e Baço",
      normalPhrasePt: "Morfologia, dimensões e ecotextura preservadas.",
      alternativePhrasesPt: ["Pâncreas parcialmente obscurecido por interposição gasosa."],
    },
    {
      id: "kidneys_bladder",
      labelPt: "Rins e Bexiga",
      normalPhrasePt:
        "Rins tópicos, dimensões preservadas, sem dilatação pielocalicial ou litíase. Bexiga de paredes regulares.",
      alternativePhrasesPt: [
        "Imagem hiperecogênica com sombra acústica posterior, compatível com nefrolitíase.",
        "Dilatação pielocalicial.",
      ],
    },
  ],
  groups: [],
  measurements: [
    {
      id: "spleen_length",
      labelPt: "Baço — diâmetro longitudinal",
      codeDisplayPt: "Baço — diâmetro longitudinal",
      observationCode: "USG_SPLEEN_LENGTH",
      ucum: "cm",
      decimals: 1,
      minPlausible: 2,
      maxPlausible: 30,
      qualifierPt: null,
      regionId: "pancreas_spleen",
      groupId: null,
    },
    kidneyLength("right"),
    kidneyLength("left"),
  ],
  formulas: [],
  calculators: [],
  classifications: [],
};
