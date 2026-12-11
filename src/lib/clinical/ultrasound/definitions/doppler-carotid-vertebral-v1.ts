import type { ProposalRule } from "../category-rules";
import type { UltrasoundCodedField } from "../coded-field";
import type { FormulaExpression } from "../formula";
import type { UltrasoundExamDefinition, UltrasoundMeasurement } from "../exam-definition";

/**
 * Doppler Colorido de Carótidas e Vertebrais, v1 (spec 04, D8; tickets 18 and 14b): peak systolic
 * and end diastolic velocities of the common, internal and external carotid and vertebral arteries,
 * and the intima-media thickness, per side; plaque and flow of each ICA and the flow direction of
 * each vertebral as coded fields. The resistive indices and the ICA/CCA ratio are declarative
 * formulas; the stenosis grade of each internal carotid is a categorical classification the engine
 * proposes from the SRU velocity thresholds and the doctor confirms or changes.
 *
 * Pending clinical validation (Dra. Adalfa): phrases, plausible ranges, stenosis criteria and the
 * proposal thresholds.
 * Sources:
 * - Grant EG et al. Carotid artery stenosis: gray-scale and Doppler US diagnosis — Society of
 *   Radiologists in Ultrasound Consensus Conference. Radiology 2003;229(2):340–346 (stenosis grades).
 * - Touboul PJ et al. Mannheim carotid intima-media thickness and plaque consensus (2004–2006–2011).
 *   Cerebrovasc Dis 2012;34(4):290–296 (IMT and plaque definition).
 * - Pourcelot resistive index: (PSV − EDV) / PSV.
 */

type Side = "right" | "left";

const SIDE_PT: Record<Side, { qualifier: string; adjective: string }> = {
  right: { qualifier: "Direita", adjective: "direita" },
  left: { qualifier: "Esquerda", adjective: "esquerda" },
};

interface VelocitySpec {
  readonly id: string;
  readonly vesselPt: string;
  readonly code: string;
  readonly codeDisplayPt: string;
  readonly max: number;
  readonly regionOf: (side: Side) => string;
}

const carotidRegion = (side: Side): string => `${side}_carotid`;
const vertebralRegion = (side: Side): string => `${side}_vertebral`;

const VELOCITIES: readonly VelocitySpec[] = [
  {
    id: "cca_psv",
    vesselPt: "ACC",
    code: "USG_CCA_PSV",
    codeDisplayPt: "Artéria carótida comum — VPS",
    max: 700,
    regionOf: carotidRegion,
  },
  {
    id: "cca_edv",
    vesselPt: "ACC",
    code: "USG_CCA_EDV",
    codeDisplayPt: "Artéria carótida comum — VDF",
    max: 400,
    regionOf: carotidRegion,
  },
  {
    id: "ica_psv",
    vesselPt: "ACI",
    code: "USG_ICA_PSV",
    codeDisplayPt: "Artéria carótida interna — VPS",
    max: 700,
    regionOf: carotidRegion,
  },
  {
    id: "ica_edv",
    vesselPt: "ACI",
    code: "USG_ICA_EDV",
    codeDisplayPt: "Artéria carótida interna — VDF",
    max: 400,
    regionOf: carotidRegion,
  },
  {
    id: "eca_psv",
    vesselPt: "ACE",
    code: "USG_ECA_PSV",
    codeDisplayPt: "Artéria carótida externa — VPS",
    max: 700,
    regionOf: carotidRegion,
  },
  {
    id: "vertebral_psv",
    vesselPt: "Vertebral",
    code: "USG_VERTEBRAL_PSV",
    codeDisplayPt: "Artéria vertebral — VPS",
    max: 400,
    regionOf: vertebralRegion,
  },
  {
    id: "vertebral_edv",
    vesselPt: "Vertebral",
    code: "USG_VERTEBRAL_EDV",
    codeDisplayPt: "Artéria vertebral — VDF",
    max: 200,
    regionOf: vertebralRegion,
  },
];

function sideMeasurements(side: Side): UltrasoundMeasurement[] {
  const { qualifier, adjective } = SIDE_PT[side];
  return [
    ...VELOCITIES.map((velocity) => ({
      id: `${side}_${velocity.id}`,
      labelPt: `${velocity.vesselPt} ${adjective} — ${velocity.id.endsWith("psv") ? "VPS" : "VDF"}`,
      codeDisplayPt: velocity.codeDisplayPt,
      observationCode: velocity.code,
      ucum: "cm/s",
      decimals: 1,
      minPlausible: 0,
      maxPlausible: velocity.max,
      qualifierPt: qualifier,
      regionId: velocity.regionOf(side),
      groupId: null,
    })),
    {
      id: `${side}_imt`,
      labelPt: `ACC ${adjective} — espessura médio-intimal`,
      codeDisplayPt: "Artéria carótida comum — espessura médio-intimal",
      observationCode: "USG_CAROTID_IMT",
      ucum: "mm",
      decimals: 2,
      minPlausible: 0.1,
      maxPlausible: 5,
      qualifierPt: qualifier,
      regionId: carotidRegion(side),
      groupId: null,
    },
  ];
}

/** Pourcelot resistive index, (PSV − EDV) / PSV, to two decimals. */
function resistiveIndex(psvId: string, edvId: string): FormulaExpression {
  return {
    op: "round",
    decimals: 2,
    arg: {
      op: "quotient",
      left: {
        op: "difference",
        left: { op: "measurement", id: psvId },
        right: { op: "measurement", id: edvId },
      },
      right: { op: "measurement", id: psvId },
    },
  };
}

function sideFormulas(side: Side): UltrasoundExamDefinition["formulas"] {
  const { adjective } = SIDE_PT[side];
  return [
    {
      id: `${side}_cca_ri`,
      labelPt: `Índice de resistência da ACC ${adjective}`,
      ucum: "1",
      expression: resistiveIndex(`${side}_cca_psv`, `${side}_cca_edv`),
      groupId: null,
    },
    {
      id: `${side}_ica_ri`,
      labelPt: `Índice de resistência da ACI ${adjective}`,
      ucum: "1",
      expression: resistiveIndex(`${side}_ica_psv`, `${side}_ica_edv`),
      groupId: null,
    },
    {
      id: `${side}_ica_cca_ratio`,
      labelPt: `Razão VPS ACI/ACC ${adjective}`,
      ucum: "1",
      expression: {
        op: "round",
        decimals: 2,
        arg: {
          op: "quotient",
          left: { op: "measurement", id: `${side}_ica_psv` },
          right: { op: "measurement", id: `${side}_cca_psv` },
        },
      },
      groupId: null,
    },
  ];
}

function vertebralFormula(side: Side): UltrasoundExamDefinition["formulas"][number] {
  return {
    id: `${side}_vertebral_ri`,
    labelPt: `Índice de resistência da vertebral ${SIDE_PT[side].adjective}`,
    ucum: "1",
    expression: resistiveIndex(`${side}_vertebral_psv`, `${side}_vertebral_edv`),
    groupId: null,
  };
}

const REFER_FOR_CONFIRMATION =
  "Correlacionar com a clínica; considerar confirmação por angiotomografia ou angiorressonância a critério do especialista.";

/** Plaque and flow of each ICA (inputs of the stenosis proposal) and flow direction of each vertebral. */
function sideCodedFields(side: Side): UltrasoundCodedField[] {
  const { qualifier, adjective } = SIDE_PT[side];
  return [
    {
      id: `${side}_ica_plaque`,
      labelPt: `ACI ${adjective} — placa ou espessamento intimal visível`,
      codeDisplayPt: "Artéria carótida interna — placa visível",
      observationCode: "USG_ICA_PLAQUE",
      qualifierPt: qualifier,
      regionId: carotidRegion(side),
      groupId: null,
      options: [
        { code: "ABSENT", labelPt: "Ausente", normal: true },
        { code: "PRESENT", labelPt: "Presente", normal: false },
      ],
    },
    {
      id: `${side}_ica_flow`,
      labelPt: `ACI ${adjective} — fluxo ao Doppler`,
      codeDisplayPt: "Artéria carótida interna — fluxo ao Doppler",
      observationCode: "USG_ICA_FLOW",
      qualifierPt: qualifier,
      regionId: carotidRegion(side),
      groupId: null,
      options: [
        { code: "PRESENT", labelPt: "Fluxo presente", normal: true },
        { code: "ABSENT", labelPt: "Sem fluxo detectável", normal: false },
      ],
    },
    {
      id: `${side}_vertebral_flow`,
      labelPt: `Vertebral ${adjective} — sentido do fluxo`,
      codeDisplayPt: "Artéria vertebral — sentido do fluxo",
      observationCode: "USG_VERTEBRAL_FLOW_DIRECTION",
      qualifierPt: qualifier,
      regionId: vertebralRegion(side),
      groupId: null,
      options: [
        { code: "ANTEGRADE", labelPt: "Anterógrado (cranial)", normal: true },
        { code: "BIDIRECTIONAL", labelPt: "Bidirecional (alternante)", normal: false },
        { code: "RETROGRADE", labelPt: "Retrógrado (invertido)", normal: false },
        { code: "ABSENT", labelPt: "Sem fluxo detectável", normal: false },
      ],
    },
  ];
}

/**
 * The grade the engine proposes from the SRU 2003 criteria (Grant et al.): the ICA peak systolic
 * velocity is the primary parameter (> 230 cm/s: ≥ 70%; 125–230: 50–69%; < 125: < 50% with a
 * visible plaque, normal without); 50–69% and ≥ 70% also need a visible plaque, so a high velocity
 * without one proposes nothing (review N22); no detectable flow proposes occlusion. Near occlusion is never
 * proposed (velocities are unreliable there): the doctor chooses it. Pending clinical validation.
 */
function stenosisRules(side: Side): ProposalRule[] {
  const psv = `${side}_ica_psv`;
  const plaque: ProposalRule["when"][number] = {
    source: "coded",
    id: `${side}_ica_plaque`,
    codes: ["PRESENT"],
  };
  return [
    {
      category: "OCCLUSION",
      when: [{ source: "coded", id: `${side}_ica_flow`, codes: ["ABSENT"] }],
    },
    { category: "GE70", when: [{ source: "measurement", id: psv, op: "gt", value: 230 }, plaque] },
    {
      category: "50-69",
      when: [{ source: "measurement", id: psv, op: "gte", value: 125 }, plaque],
    },
    {
      category: "LT50",
      when: [
        { source: "measurement", id: psv, op: "lt", value: 125 },
        { source: "coded", id: `${side}_ica_plaque`, codes: ["PRESENT"] },
      ],
    },
    {
      category: "NORMAL",
      when: [
        { source: "measurement", id: psv, op: "lt", value: 125 },
        { source: "coded", id: `${side}_ica_plaque`, codes: ["ABSENT"] },
      ],
    },
  ];
}

/** SRU consensus (Grant et al., 2003) grades of internal carotid stenosis, by diameter reduction. */
function stenosisClassification(side: Side): UltrasoundExamDefinition["classifications"][number] {
  return {
    kind: "categorical",
    id: `${side}_ica_stenosis`,
    labelPt: `Grau de estenose da ACI ${SIDE_PT[side].adjective} (critérios SRU 2003)`,
    groupId: null,
    proposalRules: stenosisRules(side),
    categories: [
      {
        code: "NORMAL",
        labelPt: "Sem estenose",
        descriptionPt:
          "VPS da ACI < 125 cm/s, sem placa ou espessamento intimal visível; razão ACI/ACC < 2,0; VDF da ACI < 40 cm/s.",
        recommendationPt: null,
      },
      {
        code: "LT50",
        labelPt: "Estenose < 50%",
        descriptionPt:
          "VPS da ACI < 125 cm/s com placa ou espessamento intimal visível (redução < 50% do diâmetro); razão ACI/ACC < 2,0; VDF da ACI < 40 cm/s.",
        recommendationPt: null,
      },
      {
        code: "50-69",
        labelPt: "Estenose de 50–69%",
        descriptionPt:
          "VPS da ACI entre 125 e 230 cm/s com placa visível (redução ≥ 50% do diâmetro); razão ACI/ACC entre 2,0 e 4,0; VDF da ACI entre 40 e 100 cm/s.",
        recommendationPt: REFER_FOR_CONFIRMATION,
      },
      {
        code: "GE70",
        labelPt: "Estenose ≥ 70%, sem suboclusão",
        descriptionPt:
          "VPS da ACI > 230 cm/s com placa e redução luminal visíveis; razão ACI/ACC > 4,0; VDF da ACI > 100 cm/s.",
        recommendationPt: REFER_FOR_CONFIRMATION,
      },
      {
        code: "NEAR_OCCLUSION",
        labelPt: "Suboclusão",
        descriptionPt:
          "Lúmen acentuadamente reduzido ao Doppler colorido; velocidades elevadas, baixas ou indetectáveis; razão ACI/ACC variável.",
        recommendationPt: REFER_FOR_CONFIRMATION,
      },
      {
        code: "OCCLUSION",
        labelPt: "Oclusão total",
        descriptionPt:
          "Sem fluxo detectável ao Doppler espectral, colorido e de amplitude; lúmen não visível ou preenchido.",
        recommendationPt: REFER_FOR_CONFIRMATION,
      },
    ],
  };
}

function carotidRegionOf(side: Side): UltrasoundExamDefinition["regions"][number] {
  const { adjective } = SIDE_PT[side];
  return {
    id: carotidRegion(side),
    labelPt: `Sistema Carotídeo ${side === "right" ? "Direito" : "Esquerdo"}`,
    normalPhrasePt:
      "Artérias carótidas comum, interna e externa pérvias, de calibre e trajeto normais. Complexo médio-intimal de espessura preservada, sem placas. Fluxo de padrão espectral e velocidades normais.",
    alternativePhrasesPt: [
      "Espessamento difuso do complexo médio-intimal.",
      `Placa ateromatosa calcificada na bifurcação carotídea ${adjective}, sem repercussão hemodinâmica.`,
      `Placa ateromatosa hipoecogênica na origem da ACI ${adjective}, com aumento das velocidades descrito abaixo.`,
      "Placa de superfície irregular/ulcerada.",
      "Trajeto tortuoso (kinking/coiling), sem repercussão hemodinâmica.",
      "Ausência de fluxo detectável, compatível com oclusão.",
    ],
  };
}

function vertebralRegionOf(side: Side): UltrasoundExamDefinition["regions"][number] {
  return {
    id: vertebralRegion(side),
    labelPt: `Artéria Vertebral ${side === "right" ? "Direita" : "Esquerda"}`,
    normalPhrasePt: "Pérvia, com fluxo anterógrado (cranial) e padrão espectral normal.",
    alternativePhrasesPt: [
      "Calibre reduzido (hipoplasia), com fluxo anterógrado.",
      "Fluxo bidirecional (alternante), sugestivo de roubo da subclávia parcial.",
      "Fluxo invertido (retrógrado), sugestivo de roubo da subclávia.",
      "Ausência de fluxo detectável, compatível com oclusão.",
    ],
  };
}

export const DOPPLER_CAROTID_VERTEBRAL_V1: UltrasoundExamDefinition = {
  key: "doppler_carotid_vertebral",
  version: 1,
  namePt: "Doppler Colorido de Carótidas e Vertebrais",
  applicableSex: null,
  clinicalValidation: "PENDING",
  normalImpressionPt:
    "Estudo Doppler das artérias carótidas e vertebrais dentro dos limites da normalidade, sem sinais de estenose hemodinamicamente significativa.",
  regions: [
    carotidRegionOf("right"),
    carotidRegionOf("left"),
    vertebralRegionOf("right"),
    vertebralRegionOf("left"),
  ],
  groups: [],
  measurements: [...sideMeasurements("right"), ...sideMeasurements("left")],
  codedFields: [...sideCodedFields("right"), ...sideCodedFields("left")],
  formulas: [
    ...sideFormulas("right"),
    ...sideFormulas("left"),
    vertebralFormula("right"),
    vertebralFormula("left"),
  ],
  calculators: [],
  classifications: [stenosisClassification("right"), stenosisClassification("left")],
};
