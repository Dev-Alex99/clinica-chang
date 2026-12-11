import { ELLIPSOID_FACTOR } from "../formula";
import type { FormulaExpression } from "../formula";
import type { UltrasoundExamDefinition } from "../exam-definition";
import { acrTiradsClassification } from "./acr-tirads";
import { lesionDimensions } from "./lesion-dimensions";

/**
 * Ultrassonografia da Tireoide, v1: the "Tireoide" quick template of before spec 04 as data, with
 * the lobe dimensions and their ellipsoid volumes, and the nodules of each lobe and of the isthmus
 * (three dimensions and an ACR TI-RADS score each, ticket 16). Pending clinical validation
 * (Dra. Adalfa): phrases, ranges, the ellipsoid factor and the TI-RADS transcription.
 */

const NODULE_LOCATIONS = [
  {
    id: "right_nodule",
    itemLabelPt: "Nódulo do lobo direito",
    locationPt: "Lobo direito",
    regionId: "right_lobe",
  },
  {
    id: "left_nodule",
    itemLabelPt: "Nódulo do lobo esquerdo",
    locationPt: "Lobo esquerdo",
    regionId: "left_lobe",
  },
  {
    id: "isthmus_nodule",
    itemLabelPt: "Nódulo do istmo",
    locationPt: "Istmo",
    regionId: "isthmus_lymph_nodes",
  },
] as const;

function lobeVolume(side: "right" | "left"): FormulaExpression {
  return {
    op: "round",
    decimals: 2,
    arg: {
      op: "product",
      args: [
        { op: "measurement", id: `${side}_lobe_length` },
        { op: "measurement", id: `${side}_lobe_width` },
        { op: "measurement", id: `${side}_lobe_depth` },
        { op: "constant", value: ELLIPSOID_FACTOR },
      ],
    },
  };
}

function lobeDimensions(side: "right" | "left") {
  const sidePt = side === "right" ? "direito" : "esquerdo";
  const regionId = `${side}_lobe`;
  const dimension = (id: string, labelPt: string, code: string, min: number, max: number) => ({
    id: `${side}_lobe_${id}`,
    labelPt: `Lobo ${sidePt} — ${labelPt}`,
    codeDisplayPt: `Tireoide, lobo — ${labelPt}`,
    observationCode: code,
    ucum: "cm",
    decimals: 1,
    minPlausible: min,
    maxPlausible: max,
    qualifierPt: `Lobo ${sidePt}`,
    regionId,
    groupId: null,
  });
  return [
    dimension("length", "comprimento", "USG_THYROID_LOBE_LENGTH", 0.5, 12),
    dimension("width", "largura", "USG_THYROID_LOBE_WIDTH", 0.2, 6),
    dimension("depth", "espessura", "USG_THYROID_LOBE_DEPTH", 0.2, 6),
  ];
}

export const THYROID_V1: UltrasoundExamDefinition = {
  key: "thyroid",
  version: 1,
  namePt: "Ultrassonografia da Tireoide",
  applicableSex: null,
  clinicalValidation: "PENDING",
  normalImpressionPt: "Glândula tireoide de aspecto ultrassonográfico normal.",
  regions: [
    {
      id: "right_lobe",
      labelPt: "Lobo Direito",
      normalPhrasePt: "Dimensões normais, contornos regulares, ecotextura homogênea.",
      alternativePhrasesPt: [
        "Ecotextura difusamente heterogênea, sugestiva de tireoidopatia difusa.",
        "Presença de nódulo, descrito abaixo.",
      ],
    },
    {
      id: "left_lobe",
      labelPt: "Lobo Esquerdo",
      normalPhrasePt: "Dimensões normais, contornos regulares, ecotextura homogênea.",
      alternativePhrasesPt: [
        "Ecotextura difusamente heterogênea, sugestiva de tireoidopatia difusa.",
        "Presença de nódulo, descrito abaixo.",
      ],
    },
    {
      id: "isthmus_lymph_nodes",
      labelPt: "Istmo e Linfonodos Cervicais",
      normalPhrasePt: "Istmo de espessura preservada. Ausência de linfonodomegalias suspeitas.",
      alternativePhrasesPt: ["Linfonodos cervicais de aspecto reacional."],
    },
  ],
  groups: NODULE_LOCATIONS.map((location) => ({
    id: location.id,
    itemLabelPt: location.itemLabelPt,
    maxItems: 10,
  })),
  measurements: [
    ...lobeDimensions("right"),
    ...lobeDimensions("left"),
    {
      id: "isthmus_thickness",
      labelPt: "Istmo — espessura",
      codeDisplayPt: "Tireoide, istmo — espessura",
      observationCode: "USG_THYROID_ISTHMUS_THICKNESS",
      ucum: "mm",
      decimals: 1,
      minPlausible: 0,
      maxPlausible: 30,
      qualifierPt: null,
      regionId: "isthmus_lymph_nodes",
      groupId: null,
    },
    ...NODULE_LOCATIONS.flatMap((location) =>
      lesionDimensions({
        prefix: location.id,
        codePrefix: "USG_THYROID_NODULE",
        codeDisplayPt: "Nódulo tireoidiano",
        locationPt: location.locationPt,
        regionId: location.regionId,
        groupId: location.id,
        maxPlausibleCm: 10,
      }),
    ),
  ],
  formulas: [
    {
      id: "right_lobe_volume",
      labelPt: "Volume do lobo direito",
      ucum: "mL",
      expression: lobeVolume("right"),
      groupId: null,
    },
    {
      id: "left_lobe_volume",
      labelPt: "Volume do lobo esquerdo",
      ucum: "mL",
      expression: lobeVolume("left"),
      groupId: null,
    },
    {
      id: "total_volume",
      labelPt: "Volume tireoidiano total",
      ucum: "mL",
      expression: {
        op: "round",
        decimals: 2,
        arg: {
          op: "sum",
          args: [
            { op: "formula", id: "right_lobe_volume" },
            { op: "formula", id: "left_lobe_volume" },
          ],
        },
      },
      groupId: null,
    },
  ],
  calculators: [],
  classifications: NODULE_LOCATIONS.map((location) =>
    acrTiradsClassification(`${location.id}_tirads`, location.id),
  ),
};
