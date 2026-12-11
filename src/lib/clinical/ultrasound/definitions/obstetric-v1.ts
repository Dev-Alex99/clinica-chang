import type { UltrasoundExamDefinition } from "../exam-definition";

/**
 * Ultrassonografia Obstétrica, v1: the "Obstétrico" quick template of before spec 04 as data, with
 * the fetal biometry per fetus (Hadlock GA and estimated weight) and the amniotic fluid index.
 * The trimester-specific exams arrive in ticket 17. Pending clinical validation (Dra. Adalfa):
 * phrases, ranges and the cited formulas.
 */

function biometry(id: string, labelPt: string, code: string, min: number, max: number) {
  return {
    id,
    labelPt,
    codeDisplayPt: `Feto — ${labelPt}`,
    observationCode: code,
    ucum: "mm",
    decimals: 1,
    minPlausible: min,
    maxPlausible: max,
    qualifierPt: null,
    regionId: "fetus_biometry",
    groupId: "fetus",
  };
}

function afiQuadrant(quadrant: 1 | 2 | 3 | 4) {
  return {
    id: `afi_q${String(quadrant)}`,
    labelPt: `ILA — quadrante ${String(quadrant)}`,
    codeDisplayPt: "ILA — maior bolsão vertical do quadrante",
    observationCode: "USG_AFI_QUADRANT",
    ucum: "cm",
    decimals: 1,
    minPlausible: 0,
    maxPlausible: 20,
    qualifierPt: `Quadrante ${String(quadrant)}`,
    regionId: "amniotic_fluid",
    groupId: null,
  };
}

const BIOMETRY_INPUTS = {
  biparietalDiameterMm: "bpd",
  headCircumferenceMm: "hc",
  abdominalCircumferenceMm: "ac",
  femurLengthMm: "fl",
};

export const OBSTETRIC_V1: UltrasoundExamDefinition = {
  key: "obstetric",
  version: 1,
  namePt: "Ultrassonografia Obstétrica",
  applicableSex: "FEMALE",
  clinicalValidation: "PENDING",
  normalImpressionPt: "Gestação tópica única, feto vivo com vitalidade e crescimento preservados.",
  regions: [
    {
      id: "fetus_biometry",
      labelPt: "Feto / Biometria",
      normalPhrasePt:
        "Feto único, situação longitudinal, apresentação cefálica, batimentos cardíacos fetais presentes e rítmicos.",
      alternativePhrasesPt: ["Apresentação pélvica.", "Gestação gemelar."],
    },
    {
      id: "placenta",
      labelPt: "Placenta",
      normalPhrasePt:
        "Inserção tópica, ecotextura homogênea, grau compatível com idade gestacional.",
      alternativePhrasesPt: ["Placenta de inserção baixa."],
    },
    {
      id: "amniotic_fluid",
      labelPt: "Líquido Amniótico",
      normalPhrasePt: "Volume normal para a idade gestacional (ILA adequado).",
      alternativePhrasesPt: [
        "Volume reduzido para a idade gestacional.",
        "Volume aumentado para a idade gestacional.",
      ],
    },
  ],
  groups: [{ id: "fetus", itemLabelPt: "Feto", maxItems: 4 }],
  measurements: [
    biometry("bpd", "Diâmetro biparietal (DBP)", "USG_FETAL_BPD", 5, 120),
    biometry("hc", "Circunferência cefálica (CC)", "USG_FETAL_HC", 20, 450),
    biometry("ac", "Circunferência abdominal (CA)", "USG_FETAL_AC", 20, 500),
    biometry("fl", "Comprimento do fêmur (CF)", "USG_FETAL_FL", 2, 100),
    afiQuadrant(1),
    afiQuadrant(2),
    afiQuadrant(3),
    afiQuadrant(4),
  ],
  formulas: [
    {
      id: "afi",
      labelPt: "Índice de líquido amniótico (ILA)",
      ucum: "cm",
      expression: {
        op: "round",
        decimals: 1,
        arg: {
          op: "sum",
          args: [1, 2, 3, 4].map(
            (quadrant) => ({ op: "measurement", id: `afi_q${String(quadrant)}` }) as const,
          ),
        },
      },
      groupId: null,
    },
  ],
  calculators: [
    { calculatorId: "hadlock_ga_combined", inputs: BIOMETRY_INPUTS, groupId: "fetus" },
    { calculatorId: "hadlock_efw", inputs: BIOMETRY_INPUTS, groupId: "fetus" },
  ],
  classifications: [],
};
