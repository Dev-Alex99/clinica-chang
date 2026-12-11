import type { UltrasoundCodedField } from "../coded-field";
import type { UltrasoundExamDefinition, UltrasoundMeasurement } from "../exam-definition";

/**
 * Doppler Colorido Arterial de Membros Inferiores, v1 (spec 04, D8; tickets 18 and 14b): the peak
 * systolic velocity and the waveform (a coded field) of each arterial segment of both limbs (one
 * qualifier per segment and side), and each stenosis found
 * as a repeatable item with its velocity ratio (PSV at the stenosis / PSV of the segment just
 * proximal) and a grade the doctor chooses.
 *
 * Pending clinical validation (Dra. Adalfa): phrases, plausible ranges and the stenosis criteria.
 * Sources:
 * - Cossman DV et al. Comparison of contrast arteriography to arterial mapping with color-flow
 *   duplex imaging in the lower extremities. J Vasc Surg 1989;10(5):522–529 (velocity ratio ≥ 2.0
 *   for a stenosis ≥ 50%).
 * - Legemate DA et al. Spectral analysis criteria in duplex scanning of aortoiliac and
 *   femoropopliteal arterial disease. Ultrasound Med Biol 1991;17(8):769–776.
 * - Kim ES et al. Interpretation of peripheral arterial and venous Doppler waveforms: a consensus
 *   statement from the Society for Vascular Medicine and Society for Vascular Ultrasound. Vasc Med
 *   2020;25(5):484–506 (waveform nomenclature).
 */

type Side = "right" | "left";

/** Feminine noun phrases, followed by the side: "Artéria femoral comum" + " direita". */
const SEGMENTS: readonly { readonly id: string; readonly namePt: string }[] = [
  { id: "common_femoral", namePt: "Artéria femoral comum" },
  { id: "deep_femoral", namePt: "Artéria femoral profunda" },
  { id: "superficial_femoral", namePt: "Artéria femoral superficial" },
  { id: "popliteal", namePt: "Artéria poplítea" },
  { id: "anterior_tibial", namePt: "Artéria tibial anterior" },
  { id: "posterior_tibial", namePt: "Artéria tibial posterior" },
  { id: "fibular", namePt: "Artéria fibular" },
  { id: "dorsalis_pedis", namePt: "Artéria pediosa" },
];

const SIDE_ADJECTIVE: Record<Side, string> = { right: "direita", left: "esquerda" };

/** One declaration of the code, shared by every segment, side and stenosis item. */
const PSV = {
  codeDisplayPt: "Artéria — VPS",
  observationCode: "USG_ARTERIAL_PSV",
  ucum: "cm/s",
  decimals: 1,
  minPlausible: 0,
  maxPlausible: 700,
} as const;

function sideMeasurements(side: Side): UltrasoundMeasurement[] {
  const adjective = SIDE_ADJECTIVE[side];
  return SEGMENTS.map((segment) => ({
    ...PSV,
    id: `${side}_${segment.id}_psv`,
    labelPt: `${segment.namePt} ${adjective} — VPS`,
    qualifierPt: `${segment.namePt} ${adjective}`,
    regionId: `${side}_limb`,
    groupId: null,
  }));
}

/**
 * Waveform nomenclature of the SVM/SVU consensus (Kim et al., 2020): multiphasic replaces
 * "triphasic/biphasic"; monophasic is qualified by its resistance.
 */
const WAVEFORM_OPTIONS: UltrasoundCodedField["options"] = [
  { code: "MULTIPHASIC", labelPt: "Multifásico (trifásico/bifásico)", normal: true },
  { code: "MONOPHASIC_HIGH_RESISTANCE", labelPt: "Monofásico de alta resistência", normal: false },
  { code: "MONOPHASIC_LOW_RESISTANCE", labelPt: "Monofásico de baixa resistência", normal: false },
  { code: "TARDUS_PARVUS", labelPt: "Tardus parvus (aceleração lentificada)", normal: false },
  { code: "ABSENT", labelPt: "Ausência de fluxo", normal: false },
];

function sideWaveforms(side: Side): UltrasoundCodedField[] {
  const adjective = SIDE_ADJECTIVE[side];
  return SEGMENTS.map((segment) => ({
    id: `${side}_${segment.id}_waveform`,
    labelPt: `${segment.namePt} ${adjective} — morfologia da onda`,
    codeDisplayPt: "Artéria — morfologia da onda espectral",
    observationCode: "USG_ARTERIAL_WAVEFORM",
    qualifierPt: `${segment.namePt} ${adjective}`,
    regionId: `${side}_limb`,
    groupId: null,
    options: WAVEFORM_OPTIONS,
  }));
}

function limbRegion(side: Side): UltrasoundExamDefinition["regions"][number] {
  return {
    id: `${side}_limb`,
    labelPt: `Sistema Arterial — Membro Inferior ${side === "right" ? "Direito" : "Esquerdo"}`,
    normalPhrasePt:
      "Artérias femorais comum, profunda e superficial, poplítea, tibiais anterior e posterior, fibular e pediosa pérvias, de calibre e trajeto normais, sem placas. Fluxo multifásico (trifásico) em todos os segmentos, com velocidades sistólicas normais.",
    alternativePhrasesPt: [
      "Espessamento parietal difuso com placas ateromatosas calcificadas esparsas, sem estenose hemodinamicamente significativa.",
      "Fluxo bifásico, com perda do componente reverso.",
      "Fluxo monofásico de alta resistência.",
      "Fluxo monofásico de baixa resistência e aceleração sistólica lentificada (padrão tardus parvus), sugestivo de obstrução proximal.",
      "Aumento focal da velocidade sistólica com turbulência pós-estenótica, descrito nas estenoses abaixo.",
      "Ausência de fluxo detectável, compatível com oclusão, com reenchimento distal por colaterais.",
    ],
  };
}

export const DOPPLER_ARTERIAL_LOWER_LIMBS_V1: UltrasoundExamDefinition = {
  key: "doppler_arterial_lower_limbs",
  version: 1,
  namePt: "Doppler Colorido Arterial de Membros Inferiores",
  applicableSex: null,
  clinicalValidation: "PENDING",
  normalImpressionPt:
    "Sistema arterial dos membros inferiores pérvio, com fluxo multifásico e sem sinais de estenose hemodinamicamente significativa ou de oclusão.",
  regions: [limbRegion("right"), limbRegion("left")],
  groups: [{ id: "stenosis", itemLabelPt: "Estenose", maxItems: 6 }],
  measurements: [
    ...sideMeasurements("right"),
    ...sideMeasurements("left"),
    {
      ...PSV,
      id: "stenosis_psv",
      labelPt: "VPS no ponto de estenose",
      // The stored qualifier is the item ("Estenose 1"); repeating the location would read twice.
      qualifierPt: null,
      regionId: null,
      groupId: "stenosis",
    },
    {
      ...PSV,
      id: "prestenotic_psv",
      labelPt: "VPS no segmento pré-estenótico",
      qualifierPt: "Segmento pré-estenótico",
      regionId: null,
      groupId: "stenosis",
    },
  ],
  codedFields: [...sideWaveforms("right"), ...sideWaveforms("left")],
  formulas: [
    {
      id: "stenosis_velocity_ratio",
      labelPt: "Razão de velocidades (VPS estenose / VPS pré-estenótica)",
      ucum: "1",
      expression: {
        op: "round",
        decimals: 2,
        arg: {
          op: "quotient",
          left: { op: "measurement", id: "stenosis_psv" },
          right: { op: "measurement", id: "prestenotic_psv" },
        },
      },
      groupId: "stenosis",
    },
  ],
  calculators: [],
  classifications: [
    {
      kind: "categorical",
      id: "stenosis_grade",
      labelPt: "Grau da estenose (razão de velocidades)",
      groupId: "stenosis",
      categories: [
        {
          code: "LT50",
          labelPt: "Estenose < 50%",
          descriptionPt: "Razão de velocidades < 2,0, com placa visível.",
          recommendationPt: null,
        },
        {
          code: "50-99",
          labelPt: "Estenose de 50–99%",
          descriptionPt:
            "Razão de velocidades ≥ 2,0, com turbulência pós-estenótica; razão ≥ 4,0 sugere estenose ≥ 75%.",
          recommendationPt:
            "Correlacionar com a clínica e o índice tornozelo-braquial, a critério do especialista.",
        },
        {
          code: "OCCLUSION",
          labelPt: "Oclusão",
          descriptionPt:
            "Ausência de fluxo detectável no segmento, com ou sem reenchimento distal por colaterais.",
          recommendationPt:
            "Correlacionar com a clínica e o índice tornozelo-braquial, a critério do especialista.",
        },
      ],
    },
  ],
};
