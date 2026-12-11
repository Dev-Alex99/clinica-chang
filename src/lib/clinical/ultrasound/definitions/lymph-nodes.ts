import type { UltrasoundExamDefinition } from "../exam-definition";

/**
 * Lymph nodes of an ultrasound exam (the cervical exam, and the regional nodes of a soft-tissue
 * exam, review N33): up to ten nodes, each with its long and short axes (cm), stored per node, and
 * its long/short axis ratio (Solbiati index, dimensionless; ≥ 2 favours a benign, elongated node;
 * < 2 a round one to clarify), computed per node. Both exams share the observation codes, so a
 * node's axes form one series whatever exam measured them.
 *
 * Sources: Solbiati L. et al., Radiology 1992 (L/S ratio); Rumack & Levine, Diagnostic Ultrasound,
 * 5th ed. (short axis usually < 1 cm). PENDING CLINICAL VALIDATION (Dra. Adalfa).
 */

type Definition = UltrasoundExamDefinition;

export const LYMPH_NODE_GROUP: Definition["groups"][number] = {
  id: "lymph_node",
  itemLabelPt: "Linfonodo",
  maxItems: 10,
};

function lymphNodeAxis(
  id: "long" | "short",
  labelPt: string,
  codeLabelPt: string,
  regionId: string,
): Definition["measurements"][number] {
  return {
    id: `lymph_node_${id}_axis`,
    labelPt,
    codeDisplayPt: `Linfonodo — ${codeLabelPt}`,
    observationCode: `USG_LYMPH_NODE_${id.toUpperCase()}_AXIS`,
    ucum: "cm",
    decimals: 1,
    minPlausible: 0.1,
    maxPlausible: 10,
    qualifierPt: null,
    regionId,
    groupId: LYMPH_NODE_GROUP.id,
  };
}

/** The long and short axes of each node, shown in `regionId`. */
export function lymphNodeMeasurements(regionId: string): Definition["measurements"] {
  return [
    lymphNodeAxis("long", "Eixo longitudinal", "eixo longitudinal", regionId),
    lymphNodeAxis("short", "Eixo transverso", "eixo transverso", regionId),
  ];
}

export const LYMPH_NODE_SOLBIATI_FORMULA: Definition["formulas"][number] = {
  id: "lymph_node_solbiati",
  labelPt: "Índice de Solbiati (eixo longitudinal / transverso)",
  ucum: "1",
  expression: {
    op: "round",
    decimals: 1,
    arg: {
      op: "quotient",
      left: { op: "measurement", id: "lymph_node_long_axis" },
      right: { op: "measurement", id: "lymph_node_short_axis" },
    },
  },
  groupId: LYMPH_NODE_GROUP.id,
};
