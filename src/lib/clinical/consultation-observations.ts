import type { SpecialtyPayload } from "./clinical-schemas";
import { prickTestObservations } from "./prick-test";
import { measurementsFromVitals } from "./vital-sign-codes";

/**
 * One measured value a prontuário projects to `observations` when it is signed (spec 04, D5):
 * a code of the `observation_codes` catalog, its value and, when the code alone does not say what
 * was measured, a qualifier (the allergen of a prick test, the region of an ultrasound measurement).
 * Only `QUANTITY` codes are projected so far; their unit comes from the catalog.
 */
export interface ObservationProjection {
  readonly code: string;
  readonly value: number;
  readonly qualifier: string | null;
}

/**
 * The measurable fields of a payload version. Each version declares its own list; the v1 payloads
 * of before spec 04 project nothing (their vital signs live in the record's `vital_signs`, and the
 * legacy Clínica Geral `vitals` is never projected).
 */
function specialtyPayloadObservations(payload: SpecialtyPayload): readonly ObservationProjection[] {
  switch (payload.specialty) {
    case "ALERGOLOGIA":
      return payload.schemaVersion === 1 ? [] : prickTestObservations(payload.values.prickTest);
    case "CLINICA_GERAL":
    case "ULTRASSONOGRAFIA":
      return [];
  }
}

/** The signed record's fields the projection reads. */
export interface ProjectedRecord {
  readonly vitalSigns: Readonly<Record<string, unknown>> | null;
  readonly specialtyPayload: SpecialtyPayload;
}

/**
 * Everything signing the record projects: its vital signs, unqualified, then the measurable fields
 * of its payload version. Pure; the signature's transaction writes them.
 */
export function consultationObservations(record: ProjectedRecord): ObservationProjection[] {
  return [
    ...measurementsFromVitals(record.vitalSigns).map(({ code, value }) => ({ code, value, qualifier: null })),
    ...specialtyPayloadObservations(record.specialtyPayload),
  ];
}
