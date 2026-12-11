import type { UltrasoundExamDefinition, UltrasoundMeasurement } from "../exam-definition";

/**
 * Fetal measurements shared by the obstetric exam definitions (ticket 17). One observation code
 * must be declared identically by every definition that uses it (`ultrasoundObservationCodeSeeds`),
 * so each code is built here once; a definition only chooses the region it is typed under.
 * Biometry and the AFI quadrants keep the declarations of `obstetric` v1.
 *
 * Plausible ranges are pending clinical validation (Dra. Adalfa).
 */

/** The repeatable group of every obstetric definition: one item per fetus (twins, triplets). */
export const FETUS_GROUP = { id: "fetus", itemLabelPt: "Feto", maxItems: 4 } as const;

interface FetalCode {
  readonly labelPt: string;
  readonly observationCode: string;
  readonly ucum: string;
  readonly decimals: number;
  readonly minPlausible: number;
  readonly maxPlausible: number;
}

const FETAL_CODES = {
  bpd: {
    labelPt: "Diâmetro biparietal (DBP)",
    observationCode: "USG_FETAL_BPD",
    ucum: "mm",
    decimals: 1,
    minPlausible: 5,
    maxPlausible: 120,
  },
  hc: {
    labelPt: "Circunferência cefálica (CC)",
    observationCode: "USG_FETAL_HC",
    ucum: "mm",
    decimals: 1,
    minPlausible: 20,
    maxPlausible: 450,
  },
  ac: {
    labelPt: "Circunferência abdominal (CA)",
    observationCode: "USG_FETAL_AC",
    ucum: "mm",
    decimals: 1,
    minPlausible: 20,
    maxPlausible: 500,
  },
  fl: {
    labelPt: "Comprimento do fêmur (CF)",
    observationCode: "USG_FETAL_FL",
    ucum: "mm",
    decimals: 1,
    minPlausible: 2,
    maxPlausible: 100,
  },
  humerus: {
    labelPt: "Comprimento do úmero",
    observationCode: "USG_FETAL_HUMERUS",
    ucum: "mm",
    decimals: 1,
    minPlausible: 2,
    maxPlausible: 90,
  },
  gestational_sac: {
    labelPt: "Diâmetro médio do saco gestacional",
    observationCode: "USG_GESTATIONAL_SAC_MSD",
    ucum: "mm",
    decimals: 1,
    minPlausible: 1,
    maxPlausible: 100,
  },
  crl: {
    labelPt: "Comprimento cabeça-nádega (CCN)",
    observationCode: "USG_FETAL_CRL",
    ucum: "mm",
    decimals: 1,
    minPlausible: 1,
    maxPlausible: 100,
  },
  nt: {
    labelPt: "Translucência nucal (TN)",
    observationCode: "USG_FETAL_NT",
    ucum: "mm",
    decimals: 1,
    minPlausible: 0.1,
    maxPlausible: 15,
  },
  fhr: {
    labelPt: "Frequência cardíaca fetal (BCF)",
    observationCode: "USG_FETAL_HEART_RATE",
    ucum: "/min",
    decimals: 0,
    minPlausible: 30,
    maxPlausible: 250,
  },
  cerebellum: {
    labelPt: "Diâmetro transverso do cerebelo",
    observationCode: "USG_FETAL_CEREBELLUM",
    ucum: "mm",
    decimals: 1,
    minPlausible: 5,
    maxPlausible: 70,
  },
  cisterna_magna: {
    labelPt: "Cisterna magna",
    observationCode: "USG_FETAL_CISTERNA_MAGNA",
    ucum: "mm",
    decimals: 1,
    minPlausible: 0.5,
    maxPlausible: 20,
  },
  lateral_ventricle: {
    labelPt: "Átrio do ventrículo lateral",
    observationCode: "USG_FETAL_LATERAL_VENTRICLE",
    ucum: "mm",
    decimals: 1,
    minPlausible: 1,
    maxPlausible: 40,
  },
  nuchal_fold: {
    labelPt: "Prega nucal",
    observationCode: "USG_FETAL_NUCHAL_FOLD",
    ucum: "mm",
    decimals: 1,
    minPlausible: 0.5,
    maxPlausible: 20,
  },
  dvp: {
    labelPt: "Maior bolsão vertical de líquido amniótico",
    observationCode: "USG_AMNIOTIC_DVP",
    ucum: "cm",
    decimals: 1,
    minPlausible: 0,
    maxPlausible: 20,
  },
} as const satisfies Record<string, FetalCode>;

export type FetalMeasurementId = keyof typeof FETAL_CODES;

/** A per-fetus measurement (measurement id = its key here), typed under `regionId`. */
export function fetalMeasurement(id: FetalMeasurementId, regionId: string): UltrasoundMeasurement {
  const code: FetalCode = FETAL_CODES[id];
  return {
    id,
    labelPt: code.labelPt,
    codeDisplayPt: `Feto — ${code.labelPt}`,
    observationCode: code.observationCode,
    ucum: code.ucum,
    decimals: code.decimals,
    minPlausible: code.minPlausible,
    maxPlausible: code.maxPlausible,
    qualifierPt: null,
    regionId,
    groupId: FETUS_GROUP.id,
  };
}

/** One quadrant of the amniotic fluid index (deepest vertical pocket, cm); not per fetus. */
export function afiQuadrant(quadrant: 1 | 2 | 3 | 4, regionId: string): UltrasoundMeasurement {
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
    regionId,
    groupId: null,
  };
}

type Definition = UltrasoundExamDefinition;

/** The declarative AFI: the sum of the four quadrants, in cm, one decimal. */
export const AFI_FORMULA: Definition["formulas"][number] = {
  id: "afi",
  labelPt: "Índice de líquido amniótico (ILA)",
  ucum: "cm",
  expression: {
    op: "round",
    decimals: 1,
    arg: {
      op: "sum",
      args: [
        { op: "measurement", id: "afi_q1" },
        { op: "measurement", id: "afi_q2" },
        { op: "measurement", id: "afi_q3" },
        { op: "measurement", id: "afi_q4" },
      ],
    },
  },
  groupId: null,
};

const BIOMETRY_INPUTS = {
  biparietalDiameterMm: "bpd",
  headCircumferenceMm: "hc",
  abdominalCircumferenceMm: "ac",
  femurLengthMm: "fl",
};

/** Hadlock GA by each parameter and combined, and Hadlock IV weight, for every fetus. */
export const HADLOCK_CITATIONS: Definition["calculators"] = [
  { calculatorId: "hadlock_ga_bpd", inputs: { valueMm: "bpd" }, groupId: FETUS_GROUP.id },
  { calculatorId: "hadlock_ga_hc", inputs: { valueMm: "hc" }, groupId: FETUS_GROUP.id },
  { calculatorId: "hadlock_ga_ac", inputs: { valueMm: "ac" }, groupId: FETUS_GROUP.id },
  { calculatorId: "hadlock_ga_fl", inputs: { valueMm: "fl" }, groupId: FETUS_GROUP.id },
  { calculatorId: "hadlock_ga_combined", inputs: BIOMETRY_INPUTS, groupId: FETUS_GROUP.id },
  { calculatorId: "hadlock_efw", inputs: BIOMETRY_INPUTS, groupId: FETUS_GROUP.id },
];

/**
 * The LMP (DUM) and the exam date, typed in the report (ticket 14b): the exam date is the day the
 * GA by the LMP is computed for, stored so the signed report reads the same on any later day.
 */
export const LMP_DATE_FIELDS: NonNullable<Definition["dateFields"]> = [
  { id: "lmp", labelPt: "Data da última menstruação (DUM)", defaultsToToday: false },
  { id: "exam_date", labelPt: "Data do exame", defaultsToToday: true },
];

/** GA and DPP by the LMP (Naegele), shown beside the GA by biometry; once per pregnancy. */
export const LMP_CITATION: Definition["calculators"][number] = {
  calculatorId: "naegele_lmp",
  inputs: { lmp: "lmp", referenceDate: "exam_date" },
  groupId: null,
};

/** The fetal presentation, chosen per fetus. */
export const PRESENTATION_CLASSIFICATION: Definition["classifications"][number] = {
  kind: "categorical",
  id: "presentation",
  labelPt: "Situação e apresentação",
  groupId: FETUS_GROUP.id,
  categories: [
    {
      code: "CEPHALIC",
      labelPt: "Cefálica",
      descriptionPt: "Situação longitudinal, apresentação cefálica.",
      recommendationPt: null,
    },
    {
      code: "BREECH",
      labelPt: "Pélvica",
      descriptionPt: "Situação longitudinal, apresentação pélvica.",
      recommendationPt: null,
    },
    {
      code: "TRANSVERSE",
      labelPt: "Córmica",
      descriptionPt: "Situação transversa, apresentação córmica.",
      recommendationPt: null,
    },
    {
      code: "OBLIQUE",
      labelPt: "Oblíqua",
      descriptionPt: "Situação oblíqua.",
      recommendationPt: null,
    },
    {
      code: "VARIABLE",
      labelPt: "Variável",
      descriptionPt: "Situação e apresentação variáveis no momento do exame.",
      recommendationPt: null,
    },
  ],
};

/** Grannum's placental maturity grade. */
export const PLACENTAL_GRADE_CLASSIFICATION: Definition["classifications"][number] = {
  kind: "categorical",
  id: "placental_grade",
  labelPt: "Grau placentário (Grannum)",
  groupId: null,
  categories: [
    {
      code: "0",
      labelPt: "Grau 0",
      descriptionPt: "Placa basal e placa coriônica lisas, parênquima homogêneo.",
      recommendationPt: null,
    },
    {
      code: "I",
      labelPt: "Grau I",
      descriptionPt: "Placa coriônica com ondulações discretas e calcificações esparsas.",
      recommendationPt: null,
    },
    {
      code: "II",
      labelPt: "Grau II",
      descriptionPt: "Indentações da placa coriônica e calcificações na placa basal.",
      recommendationPt: null,
    },
    {
      code: "III",
      labelPt: "Grau III",
      descriptionPt: "Indentações até a placa basal, delimitando cotilédones, com calcificações.",
      recommendationPt: null,
    },
  ],
};

/** Chorionicity and amnionicity of a multiple pregnancy. */
export const CHORIONICITY_CLASSIFICATION: Definition["classifications"][number] = {
  kind: "categorical",
  id: "chorionicity",
  labelPt: "Corionicidade (gestação múltipla)",
  groupId: null,
  categories: [
    {
      code: "DCDA",
      labelPt: "Dicoriônica e diamniótica",
      descriptionPt: "Duas placentas e duas cavidades amnióticas (sinal do lambda).",
      recommendationPt: null,
    },
    {
      code: "MCDA",
      labelPt: "Monocoriônica e diamniótica",
      descriptionPt: "Placenta única e duas cavidades amnióticas (sinal do T).",
      recommendationPt:
        "Seguimento ultrassonográfico seriado, conforme protocolo de gestação monocoriônica.",
    },
    {
      code: "MCMA",
      labelPt: "Monocoriônica e monoamniótica",
      descriptionPt: "Placenta única e cavidade amniótica única, sem membrana interamniótica.",
      recommendationPt: "Encaminhamento a serviço de medicina fetal.",
    },
  ],
};
