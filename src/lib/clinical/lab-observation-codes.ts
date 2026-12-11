import type {
  ObservationCodeAnswer,
  ObservationCodeSeed,
  ObservationReferenceRangeSeed,
} from "./observation-codes";

/**
 * The lab analytes of the observation catalog (spec 04, D4; OD10): about forty analytes of the
 * panels a clinic orders most, typed by the doctor from the lab report. Codes are our own readable
 * keys with their LOINC mapping (OD3). No server dependencies: the result table imports it.
 *
 * PENDENTE DE VALIDAÇÃO CLÍNICA (Dra. Adalfa): the analyte list, units, plausible ranges and every
 * default reference range below. The defaults are adult (≥ 18 years) ranges only: a child gets no
 * default and the doctor types the lab's own range. They are conservative, widely printed adult
 * intervals; each lab prints its own, which the doctor can type over (the row keeps that snapshot).
 * A bound is the last normal value at the code's `decimals` (`interpretObservation`): "< 5,7" is
 * stored as 5,6 with one decimal, "> 40" as 41 with none (review N19).
 * Sources:
 * - Glicemia de jejum < 100 mg/dL e HbA1c < 5,7%: Diretriz da Sociedade Brasileira de Diabetes 2023.
 * - Colesterol total < 190, HDL > 40, triglicerídeos < 150 mg/dL (jejum), LDL < 130 mg/dL (baixo
 *   risco; a meta depende do risco): Atualização da Diretriz Brasileira de Dislipidemias e
 *   Prevenção da Aterosclerose — SBC 2017, e Consenso Brasileiro para a Normatização da
 *   Determinação Laboratorial do Perfil Lipídico (2016).
 * - 25-OH-vitamina D > 20 ng/mL (população geral; 30–60 em grupos de risco), > 100 ng/mL risco de
 *   toxicidade: Posicionamento SBPC/ML e SBEM, 2017.
 * - TSH 0,4–4,5 mUI/L: faixa populacional (NHANES III) usada pela American Thyroid Association.
 * - Hemograma, função renal e hepática, eletrólitos, ferro, B12, PCR, IgE e EAS: intervalos de
 *   referência de adultos de uso corrente nos laboratórios brasileiros (Tietz, Clinical Guide to
 *   Laboratory Tests), INR incluído (0,8–1,2 sem anticoagulação). Os valores críticos (pânico)
 *   estão em `lab-critical-values.ts` (ticket 21).
 */

/** The UCUM units of the lab analytes as a Brazilian lab report prints them. */
export const LAB_UNIT_LABELS: Readonly<Record<string, string>> = {
  "10*3/uL": "mil/µL",
  "10*6/uL": "milhões/µL",
  "m[IU]/L": "mUI/L",
  "k[IU]/L": "kUI/L",
  "[pH]": "",
  "{INR}": "",
};

/** UCUM unit as the doctor reads it. */
export function labUnitLabel(unit: string | null): string {
  return unit === null ? "" : (LAB_UNIT_LABELS[unit] ?? unit);
}

/** 18 years in days: the defaults below apply from this age. */
export const ADULT_FROM_DAYS = 6575;

/** Days of age when the adult defaults stop applying: never. */
const adult = { ageFromDays: ADULT_FROM_DAYS, ageToDays: null } as const;

function both(
  low: number | null,
  high: number | null,
  text: string | null = null,
): ObservationReferenceRangeSeed[] {
  return [{ biologicalSex: null, ...adult, low, high, text }];
}

function bySex(
  male: readonly [number | null, number | null],
  female: readonly [number | null, number | null],
): ObservationReferenceRangeSeed[] {
  return [
    { biologicalSex: "MALE", ...adult, low: male[0], high: male[1], text: null },
    { biologicalSex: "FEMALE", ...adult, low: female[0], high: female[1], text: null },
  ];
}

interface LabQuantity {
  readonly code: string;
  readonly loinc: string | null;
  readonly displayPt: string;
  readonly ucum: string;
  readonly decimals: number;
  readonly plausible: readonly [number, number];
  readonly ranges: readonly ObservationReferenceRangeSeed[];
}

function quantity(spec: LabQuantity): ObservationCodeSeed {
  // The unisex adult range doubles as the catalog default the Evolução band falls back on.
  const unisex = spec.ranges.length === 1 ? spec.ranges[0] : undefined;
  return {
    code: spec.code,
    loinc: spec.loinc,
    displayPt: spec.displayPt,
    category: "LAB",
    valueType: "QUANTITY",
    ucum: spec.ucum,
    decimals: spec.decimals,
    minPlausible: spec.plausible[0],
    maxPlausible: spec.plausible[1],
    answers: null,
    defaultReferenceLow: unisex?.low ?? null,
    defaultReferenceHigh: unisex?.high ?? null,
    defaultReferenceText: unisex?.text ?? null,
    referenceRanges: spec.ranges,
  };
}

/** Urine dipstick grades: only "Negativo" is normal. */
const DIPSTICK_ANSWERS: readonly ObservationCodeAnswer[] = [
  { code: "NEGATIVE", labelPt: "Negativo", normal: true },
  { code: "TRACE", labelPt: "Traços", normal: false },
  { code: "POS1", labelPt: "+", normal: false },
  { code: "POS2", labelPt: "++", normal: false },
  { code: "POS3", labelPt: "+++", normal: false },
];

const PRESENCE_ANSWERS: readonly ObservationCodeAnswer[] = [
  { code: "NEGATIVE", labelPt: "Negativo", normal: true },
  { code: "POSITIVE", labelPt: "Positivo", normal: false },
];

function coded(
  code: string,
  loinc: string,
  displayPt: string,
  answers: readonly ObservationCodeAnswer[],
): ObservationCodeSeed {
  return {
    code,
    loinc,
    displayPt,
    category: "LAB",
    valueType: "CODED",
    ucum: null,
    decimals: null,
    minPlausible: null,
    maxPlausible: null,
    answers,
    defaultReferenceLow: null,
    defaultReferenceHigh: null,
    defaultReferenceText: "Negativo",
    referenceRanges: both(null, null, "Negativo"),
  };
}

export const LAB_OBSERVATION_CODES: readonly ObservationCodeSeed[] = [
  // Hemograma
  quantity({
    code: "HEMOGLOBIN",
    loinc: "718-7",
    displayPt: "Hemoglobina",
    ucum: "g/dL",
    decimals: 1,
    plausible: [1, 25],
    ranges: bySex([13.5, 17.5], [12, 15.5]),
  }),
  quantity({
    code: "HEMATOCRIT",
    loinc: "4544-3",
    displayPt: "Hematócrito",
    ucum: "%",
    decimals: 1,
    plausible: [5, 80],
    ranges: bySex([41, 53], [36, 46]),
  }),
  quantity({
    code: "ERYTHROCYTES",
    loinc: "789-8",
    displayPt: "Hemácias",
    ucum: "10*6/uL",
    decimals: 2,
    plausible: [0.5, 10],
    ranges: bySex([4.5, 5.9], [4, 5.2]),
  }),
  quantity({
    code: "MCV",
    loinc: "787-2",
    displayPt: "VCM",
    ucum: "fL",
    decimals: 1,
    plausible: [40, 150],
    ranges: both(80, 100),
  }),
  quantity({
    code: "MCH",
    loinc: "785-6",
    displayPt: "HCM",
    ucum: "pg",
    decimals: 1,
    plausible: [10, 60],
    ranges: both(27, 33),
  }),
  quantity({
    code: "MCHC",
    loinc: "786-4",
    displayPt: "CHCM",
    ucum: "g/dL",
    decimals: 1,
    plausible: [20, 45],
    ranges: both(32, 36),
  }),
  quantity({
    code: "RDW",
    loinc: "788-0",
    displayPt: "RDW",
    ucum: "%",
    decimals: 1,
    plausible: [5, 40],
    ranges: both(11.5, 14.5),
  }),
  quantity({
    code: "LEUKOCYTES",
    loinc: "6690-2",
    displayPt: "Leucócitos",
    ucum: "10*3/uL",
    decimals: 2,
    plausible: [0.1, 500],
    ranges: both(4, 11),
  }),
  quantity({
    code: "NEUTROPHILS",
    loinc: "751-8",
    displayPt: "Neutrófilos",
    ucum: "10*3/uL",
    decimals: 2,
    plausible: [0, 300],
    ranges: both(1.8, 7.7),
  }),
  quantity({
    code: "LYMPHOCYTES",
    loinc: "731-0",
    displayPt: "Linfócitos",
    ucum: "10*3/uL",
    decimals: 2,
    plausible: [0, 300],
    ranges: both(1, 4.8),
  }),
  quantity({
    code: "EOSINOPHILS",
    loinc: "711-2",
    displayPt: "Eosinófilos",
    ucum: "10*3/uL",
    decimals: 2,
    plausible: [0, 100],
    ranges: both(0, 0.5),
  }),
  quantity({
    code: "PLATELETS",
    loinc: "777-3",
    displayPt: "Plaquetas",
    ucum: "10*3/uL",
    decimals: 0,
    plausible: [1, 3000],
    ranges: both(150, 450),
  }),
  // Glicemia
  quantity({
    code: "GLUCOSE_FASTING",
    loinc: "1558-6",
    displayPt: "Glicemia de jejum",
    ucum: "mg/dL",
    decimals: 0,
    plausible: [10, 2000],
    ranges: both(70, 99),
  }),
  quantity({
    code: "HBA1C",
    loinc: "4548-4",
    displayPt: "Hemoglobina glicada (HbA1c)",
    ucum: "%",
    decimals: 1,
    plausible: [2, 25],
    ranges: both(null, 5.6),
  }),
  // Perfil lipídico
  quantity({
    code: "CHOLESTEROL_TOTAL",
    loinc: "2093-3",
    displayPt: "Colesterol total",
    ucum: "mg/dL",
    decimals: 0,
    plausible: [20, 1500],
    ranges: both(null, 189, "Desejável: < 190 mg/dL"),
  }),
  quantity({
    code: "HDL",
    loinc: "2085-9",
    displayPt: "HDL-colesterol",
    ucum: "mg/dL",
    decimals: 0,
    plausible: [2, 250],
    ranges: both(41, null, "Desejável: > 40 mg/dL"),
  }),
  quantity({
    code: "LDL",
    loinc: "13457-7",
    displayPt: "LDL-colesterol",
    ucum: "mg/dL",
    decimals: 0,
    plausible: [1, 1000],
    ranges: both(null, 129, "Baixo risco: < 130 mg/dL; meta conforme o risco"),
  }),
  quantity({
    code: "TRIGLYCERIDES",
    loinc: "2571-8",
    displayPt: "Triglicerídeos",
    ucum: "mg/dL",
    decimals: 0,
    plausible: [5, 10000],
    ranges: both(null, 149, "Jejum: < 150 mg/dL; sem jejum: < 175 mg/dL"),
  }),
  // Função renal e eletrólitos
  quantity({
    code: "UREA",
    loinc: "3091-6",
    displayPt: "Ureia",
    ucum: "mg/dL",
    decimals: 0,
    plausible: [1, 600],
    ranges: both(15, 45),
  }),
  quantity({
    code: "CREATININE",
    loinc: "2160-0",
    displayPt: "Creatinina",
    ucum: "mg/dL",
    decimals: 2,
    plausible: [0.05, 30],
    ranges: bySex([0.7, 1.3], [0.6, 1.1]),
  }),
  quantity({
    code: "URIC_ACID",
    loinc: "3084-1",
    displayPt: "Ácido úrico",
    ucum: "mg/dL",
    decimals: 1,
    plausible: [0.1, 30],
    ranges: bySex([3.4, 7], [2.4, 6]),
  }),
  quantity({
    code: "SODIUM",
    loinc: "2951-2",
    displayPt: "Sódio",
    ucum: "mmol/L",
    decimals: 0,
    plausible: [90, 200],
    ranges: both(135, 145),
  }),
  quantity({
    code: "POTASSIUM",
    loinc: "2823-3",
    displayPt: "Potássio",
    ucum: "mmol/L",
    decimals: 1,
    plausible: [1, 12],
    ranges: both(3.5, 5.1),
  }),
  // Função hepática
  quantity({
    code: "AST",
    loinc: "1920-8",
    displayPt: "TGO (AST)",
    ucum: "U/L",
    decimals: 0,
    plausible: [1, 20000],
    ranges: both(null, 40),
  }),
  quantity({
    code: "ALT",
    loinc: "1742-6",
    displayPt: "TGP (ALT)",
    ucum: "U/L",
    decimals: 0,
    plausible: [1, 20000],
    ranges: both(null, 41),
  }),
  quantity({
    code: "GGT",
    loinc: "2324-2",
    displayPt: "Gama GT",
    ucum: "U/L",
    decimals: 0,
    plausible: [1, 5000],
    ranges: bySex([null, 60], [null, 40]),
  }),
  quantity({
    code: "ALKALINE_PHOSPHATASE",
    loinc: "6768-6",
    displayPt: "Fosfatase alcalina",
    ucum: "U/L",
    decimals: 0,
    plausible: [1, 5000],
    ranges: both(40, 130),
  }),
  quantity({
    code: "BILIRUBIN_TOTAL",
    loinc: "1975-2",
    displayPt: "Bilirrubina total",
    ucum: "mg/dL",
    decimals: 2,
    plausible: [0, 60],
    ranges: both(null, 1.2),
  }),
  quantity({
    code: "BILIRUBIN_DIRECT",
    loinc: "1968-7",
    displayPt: "Bilirrubina direta",
    ucum: "mg/dL",
    decimals: 2,
    plausible: [0, 40],
    ranges: both(null, 0.3),
  }),
  quantity({
    code: "ALBUMIN",
    loinc: "1751-7",
    displayPt: "Albumina",
    ucum: "g/dL",
    decimals: 1,
    plausible: [0.5, 8],
    ranges: both(3.5, 5.2),
  }),
  // Tireoide
  quantity({
    code: "TSH",
    loinc: "3016-3",
    displayPt: "TSH",
    ucum: "m[IU]/L",
    decimals: 2,
    plausible: [0, 500],
    ranges: both(0.4, 4.5),
  }),
  quantity({
    code: "FREE_T4",
    loinc: "3024-7",
    displayPt: "T4 livre",
    ucum: "ng/dL",
    decimals: 2,
    plausible: [0, 10],
    ranges: both(0.9, 1.7),
  }),
  // Coagulação (ticket 21: o INR tem valor crítico)
  quantity({
    code: "INR",
    loinc: "6301-6",
    displayPt: "INR (tempo de protrombina)",
    ucum: "{INR}",
    decimals: 2,
    plausible: [0.5, 20],
    ranges: both(
      0.8,
      1.2,
      "Sem anticoagulação: 0,8–1,2; em uso de anticoagulante, alvo conforme a indicação",
    ),
  }),
  // Ferro, vitaminas, inflamação e alergia
  quantity({
    code: "FERRITIN",
    loinc: "2276-4",
    displayPt: "Ferritina",
    ucum: "ng/mL",
    decimals: 0,
    plausible: [0, 99999],
    ranges: bySex([30, 400], [15, 150]),
  }),
  quantity({
    code: "VITAMIN_D_25OH",
    loinc: "1989-3",
    displayPt: "25-OH-vitamina D",
    ucum: "ng/mL",
    decimals: 1,
    plausible: [1, 300],
    ranges: both(20.1, 100, "> 20 ng/mL (população geral); 30–60 ng/mL em grupos de risco"),
  }),
  quantity({
    code: "VITAMIN_B12",
    loinc: "2132-9",
    displayPt: "Vitamina B12",
    ucum: "pg/mL",
    decimals: 0,
    plausible: [10, 20000],
    ranges: both(200, 900),
  }),
  quantity({
    code: "CRP",
    loinc: "1988-5",
    displayPt: "Proteína C reativa",
    ucum: "mg/L",
    decimals: 1,
    plausible: [0, 1000],
    ranges: both(null, 5),
  }),
  quantity({
    code: "IGE_TOTAL",
    loinc: "19113-0",
    displayPt: "IgE total",
    ucum: "k[IU]/L",
    decimals: 0,
    plausible: [0, 50000],
    ranges: both(null, 100),
  }),
  // EAS (urina tipo I) básico
  quantity({
    code: "URINE_PH",
    loinc: "2756-5",
    displayPt: "pH urinário",
    ucum: "[pH]",
    decimals: 1,
    plausible: [4, 10],
    ranges: both(5, 8),
  }),
  coded("URINE_PROTEIN", "20454-5", "Proteínas na urina", DIPSTICK_ANSWERS),
  coded("URINE_GLUCOSE", "25428-4", "Glicose na urina", DIPSTICK_ANSWERS),
  coded("URINE_BLOOD", "5794-3", "Hemoglobina na urina", DIPSTICK_ANSWERS),
  coded("URINE_LEUKOCYTE_ESTERASE", "5799-2", "Leucócitos (esterase) na urina", DIPSTICK_ANSWERS),
  coded("URINE_NITRITE", "5802-4", "Nitrito na urina", PRESENCE_ANSWERS),
];

/** A group of analytes reported together (hemograma, perfil lipídico, …): `observation_panels`. */
export interface ObservationPanelSeed {
  readonly code: string;
  readonly displayPt: string;
  /** Observation codes in the order the lab report lists them. */
  readonly members: readonly string[];
}

export const OBSERVATION_PANEL_SEEDS: readonly ObservationPanelSeed[] = [
  {
    code: "CBC",
    displayPt: "Hemograma completo",
    members: [
      "HEMOGLOBIN",
      "HEMATOCRIT",
      "ERYTHROCYTES",
      "MCV",
      "MCH",
      "MCHC",
      "RDW",
      "LEUKOCYTES",
      "NEUTROPHILS",
      "LYMPHOCYTES",
      "EOSINOPHILS",
      "PLATELETS",
    ],
  },
  { code: "GLUCOSE_FASTING", displayPt: "Glicemia de jejum", members: ["GLUCOSE_FASTING"] },
  { code: "HBA1C", displayPt: "Hemoglobina glicada", members: ["HBA1C"] },
  {
    code: "LIPID_PANEL",
    displayPt: "Perfil lipídico",
    members: ["CHOLESTEROL_TOTAL", "HDL", "LDL", "TRIGLYCERIDES"],
  },
  { code: "TRIGLYCERIDES", displayPt: "Triglicerídeos", members: ["TRIGLYCERIDES"] },
  {
    code: "RENAL_PANEL",
    displayPt: "Função renal",
    members: ["UREA", "CREATININE", "SODIUM", "POTASSIUM"],
  },
  { code: "UREA", displayPt: "Ureia", members: ["UREA"] },
  { code: "CREATININE", displayPt: "Creatinina", members: ["CREATININE"] },
  { code: "URIC_ACID", displayPt: "Ácido úrico", members: ["URIC_ACID"] },
  { code: "SODIUM", displayPt: "Sódio", members: ["SODIUM"] },
  { code: "POTASSIUM", displayPt: "Potássio", members: ["POTASSIUM"] },
  {
    code: "HEPATIC_PANEL",
    displayPt: "Hepatograma",
    members: [
      "AST",
      "ALT",
      "GGT",
      "ALKALINE_PHOSPHATASE",
      "BILIRUBIN_TOTAL",
      "BILIRUBIN_DIRECT",
      "ALBUMIN",
    ],
  },
  { code: "AST", displayPt: "TGO (AST)", members: ["AST"] },
  { code: "ALT", displayPt: "TGP (ALT)", members: ["ALT"] },
  { code: "GGT", displayPt: "Gama GT", members: ["GGT"] },
  {
    code: "ALKALINE_PHOSPHATASE",
    displayPt: "Fosfatase alcalina",
    members: ["ALKALINE_PHOSPHATASE"],
  },
  {
    code: "BILIRUBINS",
    displayPt: "Bilirrubinas",
    members: ["BILIRUBIN_TOTAL", "BILIRUBIN_DIRECT"],
  },
  { code: "THYROID_PANEL", displayPt: "Função tireoidiana", members: ["TSH", "FREE_T4"] },
  { code: "TSH", displayPt: "TSH", members: ["TSH"] },
  { code: "FREE_T4", displayPt: "T4 livre", members: ["FREE_T4"] },
  { code: "INR", displayPt: "INR (tempo de protrombina)", members: ["INR"] },
  { code: "FERRITIN", displayPt: "Ferritina", members: ["FERRITIN"] },
  { code: "VITAMIN_D_25OH", displayPt: "Vitamina D", members: ["VITAMIN_D_25OH"] },
  { code: "VITAMIN_B12", displayPt: "Vitamina B12", members: ["VITAMIN_B12"] },
  { code: "CRP", displayPt: "PCR", members: ["CRP"] },
  { code: "IGE_TOTAL", displayPt: "IgE total", members: ["IGE_TOTAL"] },
  {
    code: "URINALYSIS",
    displayPt: "EAS (urina tipo I)",
    members: [
      "URINE_PH",
      "URINE_PROTEIN",
      "URINE_GLUCOSE",
      "URINE_BLOOD",
      "URINE_LEUKOCYTE_ESTERASE",
      "URINE_NITRITE",
    ],
  },
];

/**
 * The panel of each `BR_EXAMS_CATALOG` entry with a numeric result, by catalog id. Kept here, not in
 * the catalog file, so the catalog does not grow; a test pins that every id exists there. An exam
 * absent from this map has no panel: the doctor adds loose analytes.
 */
export const EXAM_CATALOG_PANELS: Readonly<Record<string, string>> = {
  "exam-hemograma": "CBC",
  "exam-glicemia-jejum": "GLUCOSE_FASTING",
  "exam-hba1c": "HBA1C",
  "exam-colesterol-total-fracoes": "LIPID_PANEL",
  "exam-triglicerideos": "TRIGLYCERIDES",
  "exam-ureia": "UREA",
  "exam-creatinina": "CREATININE",
  "exam-tgo-ast": "AST",
  "exam-tgp-alt": "ALT",
  "exam-gama-gt": "GGT",
  "exam-fosfatase-alcalina": "ALKALINE_PHOSPHATASE",
  "exam-bilirrubinas": "BILIRUBINS",
  "exam-acido-urico": "URIC_ACID",
  "exam-sodio": "SODIUM",
  "exam-potassio": "POTASSIUM",
  "exam-tsh": "TSH",
  "exam-t4-livre": "FREE_T4",
  "exam-vitamina-d": "VITAMIN_D_25OH",
  "exam-vitamina-b12": "VITAMIN_B12",
  "exam-ferritina": "FERRITIN",
  "exam-pcr": "CRP",
  "exam-eas-urina-1": "URINALYSIS",
  "exam-ige-total": "IGE_TOTAL",
};
