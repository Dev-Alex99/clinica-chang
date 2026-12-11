import type { UltrasoundMeasurement } from "../exam-definition";

/**
 * The three orthogonal dimensions of one lesion of a repeatable group (a thyroid nodule, a breast
 * or adnexal lesion), in cm. Each group of a definition is one location (a lobe, a breast, a side):
 * the group numbers the lesion and the qualifier names the location, so a code's series keeps
 * lesions of different sides apart (`"Nódulo do lobo direito 1 — Lobo direito"`).
 */
export interface LesionDimensionsSpec {
  /** Measurement id prefix: `right_nodule` → `right_nodule_length`. */
  readonly prefix: string;
  /** Observation code prefix: `USG_THYROID_NODULE` → `USG_THYROID_NODULE_LENGTH`. */
  readonly codePrefix: string;
  /** `display_pt` prefix of the codes: "Nódulo tireoidiano". */
  readonly codeDisplayPt: string;
  /** The location, as the observation's qualifier and in the label: "Lobo direito". */
  readonly locationPt: string;
  readonly regionId: string;
  readonly groupId: string;
  readonly maxPlausibleCm: number;
}

export function lesionDimensions(spec: LesionDimensionsSpec): UltrasoundMeasurement[] {
  const dimension = (id: "length" | "width" | "depth", labelPt: string): UltrasoundMeasurement => ({
    id: `${spec.prefix}_${id}`,
    labelPt: `${labelPt} (${spec.locationPt.toLowerCase()})`,
    codeDisplayPt: `${spec.codeDisplayPt} — ${labelPt.toLowerCase()}`,
    observationCode: `${spec.codePrefix}_${id.toUpperCase()}`,
    ucum: "cm",
    decimals: 1,
    minPlausible: 0.1,
    maxPlausible: spec.maxPlausibleCm,
    qualifierPt: spec.locationPt,
    regionId: spec.regionId,
    groupId: spec.groupId,
  });
  return [dimension("length", "Comprimento"), dimension("width", "Largura"), dimension("depth", "Espessura")];
}
