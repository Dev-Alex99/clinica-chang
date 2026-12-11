import type { UltrasoundCodedField } from "../coded-field";
import type { UltrasoundExamDefinition, UltrasoundMeasurement } from "../exam-definition";

/**
 * Doppler Colorido Venoso de Membros Inferiores, v1 (spec 04, D8; tickets 18 and 14b): patency,
 * compressibility and reflux of the deep and superficial veins, segment by segment and side by
 * side. Patency, compressibility and reflux are coded fields (closed answers projected as coded
 * observations); the findings keep their one-click phrases; the reflux time and the saphenous
 * diameters are measurements, each segment and side its own qualifier.
 *
 * Pending clinical validation (Dra. Adalfa): phrases, plausible ranges and the reflux thresholds
 * quoted in the phrases. Sources:
 * - Labropoulos N et al. Definition of venous reflux in lower-extremity veins. J Vasc Surg
 *   2003;38(4):793–798 (reflux > 500 ms in superficial and calf veins, > 1000 ms in femoral and
 *   popliteal veins).
 * - Coleridge-Smith P et al. Duplex ultrasound investigation of the veins in chronic venous disease
 *   of the lower limbs — UIP consensus document, part I. Eur J Vasc Endovasc Surg 2006;31(1):83–92.
 * - De Maeseneer MG et al. ESVS 2022 Clinical Practice Guidelines on the Management of Chronic
 *   Venous Disease of the Lower Limbs. Eur J Vasc Endovasc Surg 2022;63(2):184–267.
 * - Needleman L et al. Ultrasound for lower extremity deep venous thrombosis: multidisciplinary
 *   recommendations from the Society of Radiologists in Ultrasound Consensus Conference.
 *   Circulation 2018;137(14):1505–1515 (compressibility).
 */

type Side = "right" | "left";
type System = "deep" | "superficial";

interface Segment {
  readonly id: string;
  /** Feminine noun phrase, followed by the side: "Veia femoral comum" + " direita". */
  readonly namePt: string;
  readonly system: System;
  readonly diameter: boolean;
}

const SEGMENTS: readonly Segment[] = [
  { id: "common_femoral", namePt: "Veia femoral comum", system: "deep", diameter: false },
  { id: "femoral", namePt: "Veia femoral", system: "deep", diameter: false },
  { id: "popliteal", namePt: "Veia poplítea", system: "deep", diameter: false },
  { id: "sfj", namePt: "Junção safenofemoral", system: "superficial", diameter: false },
  { id: "gsv_thigh", namePt: "Veia safena magna na coxa", system: "superficial", diameter: true },
  { id: "ssv", namePt: "Veia safena parva", system: "superficial", diameter: true },
];

const SIDE_ADJECTIVE: Record<Side, string> = { right: "direita", left: "esquerda" };
const SIDE_LIMB: Record<Side, string> = {
  right: "Membro Inferior Direito",
  left: "Membro Inferior Esquerdo",
};

function regionId(side: Side, system: System): string {
  return `${side}_${system}`;
}

function sideMeasurements(side: Side): UltrasoundMeasurement[] {
  const adjective = SIDE_ADJECTIVE[side];
  const reflux = SEGMENTS.map((segment) => ({
    id: `${side}_${segment.id}_reflux`,
    labelPt: `${segment.namePt} ${adjective} — tempo de refluxo`,
    codeDisplayPt: "Veia — tempo de refluxo",
    observationCode: "USG_VENOUS_REFLUX_TIME",
    ucum: "ms",
    decimals: 0,
    minPlausible: 0,
    maxPlausible: 10_000,
    qualifierPt: `${segment.namePt} ${adjective}`,
    regionId: regionId(side, segment.system),
    groupId: null,
  }));
  const diameters = SEGMENTS.filter((segment) => segment.diameter).map((segment) => ({
    id: `${side}_${segment.id}_diameter`,
    labelPt: `${segment.namePt} ${adjective} — diâmetro`,
    codeDisplayPt: "Veia — diâmetro",
    observationCode: "USG_VEIN_DIAMETER",
    ucum: "mm",
    decimals: 1,
    minPlausible: 0.5,
    maxPlausible: 30,
    qualifierPt: `${segment.namePt} ${adjective}`,
    regionId: regionId(side, segment.system),
    groupId: null,
  }));
  return [...reflux, ...diameters];
}

interface CodedSpec {
  readonly suffix: string;
  readonly labelPt: string;
  readonly code: string;
  readonly codeDisplayPt: string;
  readonly options: UltrasoundCodedField["options"];
}

/** Closed answers per segment (Needleman 2018 for compressibility; Labropoulos 2003 for reflux). */
const CODED: readonly CodedSpec[] = [
  {
    suffix: "patency",
    labelPt: "perviedade",
    code: "USG_VEIN_PATENCY",
    codeDisplayPt: "Veia — perviedade",
    options: [
      { code: "PATENT", labelPt: "Pérvia", normal: true },
      { code: "PARTIAL_THROMBUS", labelPt: "Trombose parcial", normal: false },
      { code: "OCCLUSIVE_THROMBUS", labelPt: "Trombose oclusiva", normal: false },
      { code: "RECANALIZED", labelPt: "Recanalização parcial (sequela)", normal: false },
    ],
  },
  {
    suffix: "compressibility",
    labelPt: "compressibilidade",
    code: "USG_VEIN_COMPRESSIBILITY",
    codeDisplayPt: "Veia — compressibilidade",
    options: [
      { code: "FULLY_COMPRESSIBLE", labelPt: "Totalmente compressível", normal: true },
      { code: "PARTIALLY_COMPRESSIBLE", labelPt: "Parcialmente compressível", normal: false },
      { code: "NOT_COMPRESSIBLE", labelPt: "Não compressível", normal: false },
    ],
  },
  {
    suffix: "reflux",
    labelPt: "refluxo patológico",
    code: "USG_VENOUS_REFLUX",
    codeDisplayPt: "Veia — refluxo patológico",
    options: [
      { code: "ABSENT", labelPt: "Ausente", normal: true },
      { code: "PRESENT", labelPt: "Presente", normal: false },
    ],
  },
];

function sideCodedFields(side: Side): UltrasoundCodedField[] {
  const adjective = SIDE_ADJECTIVE[side];
  return SEGMENTS.flatMap((segment) =>
    CODED.map((spec) => ({
      id: `${side}_${segment.id}_${spec.suffix}`,
      labelPt: `${segment.namePt} ${adjective} — ${spec.labelPt}`,
      codeDisplayPt: spec.codeDisplayPt,
      observationCode: spec.code,
      qualifierPt: `${segment.namePt} ${adjective}`,
      regionId: regionId(side, segment.system),
      groupId: null,
      options: spec.options,
    })),
  );
}

function sideRegions(side: Side): UltrasoundExamDefinition["regions"] {
  return [
    {
      id: regionId(side, "deep"),
      labelPt: `Sistema Venoso Profundo — ${SIDE_LIMB[side]}`,
      normalPhrasePt:
        "Veias femoral comum, femoral, poplítea e veias da panturrilha pérvias, de calibre normal, totalmente compressíveis, com fluxo espontâneo, fásico com a respiração e aumentado à compressão distal. Ausência de refluxo patológico (tempo de refluxo < 1.000 ms nas veias femorais e poplítea).",
      alternativePhrasesPt: [
        "Veia não compressível, com material ecogênico intraluminal e ausência de fluxo ao Doppler colorido, compatível com trombose venosa profunda aguda.",
        "Trombose parcial, com fluxo residual periférico ao trombo.",
        "Espessamento parietal e trabeculações com recanalização parcial, compatíveis com sequela de trombose venosa prévia.",
        "Refluxo patológico (tempo de refluxo > 1.000 ms) à manobra de Valsalva/compressão distal.",
        "Fluxo contínuo, sem fasicidade respiratória, sugerindo obstrução venosa proximal.",
      ],
    },
    {
      id: regionId(side, "superficial"),
      labelPt: `Sistema Venoso Superficial — ${SIDE_LIMB[side]}`,
      normalPhrasePt:
        "Veias safenas magna e parva pérvias, de calibre normal, compressíveis, sem refluxo patológico (tempo de refluxo < 500 ms). Junções safenofemoral e safenopoplítea competentes.",
      alternativePhrasesPt: [
        "Junção safenofemoral incompetente, com refluxo patológico (tempo de refluxo > 500 ms).",
        "Veia safena magna com refluxo segmentar.",
        "Junção safenopoplítea incompetente, com refluxo na veia safena parva.",
        "Veias tributárias varicosas, com refluxo.",
        "Veia perfurante insuficiente, com fluxo bidirecional.",
        "Trombose venosa superficial, com veia não compressível e material ecogênico intraluminal.",
      ],
    },
  ];
}

export const DOPPLER_VENOUS_LOWER_LIMBS_V1: UltrasoundExamDefinition = {
  key: "doppler_venous_lower_limbs",
  version: 1,
  namePt: "Doppler Colorido Venoso de Membros Inferiores",
  applicableSex: null,
  clinicalValidation: "PENDING",
  normalImpressionPt:
    "Sistemas venosos profundo e superficial dos membros inferiores pérvios e competentes, sem sinais de trombose venosa ou de refluxo patológico.",
  regions: [...sideRegions("right"), ...sideRegions("left")],
  groups: [],
  measurements: [...sideMeasurements("right"), ...sideMeasurements("left")],
  codedFields: [...sideCodedFields("right"), ...sideCodedFields("left")],
  formulas: [],
  calculators: [],
  classifications: [],
};
