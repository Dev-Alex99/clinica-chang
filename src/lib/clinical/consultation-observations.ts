import type { SpecialtyPayload } from "./clinical-schemas";
import { formDefinitionFor } from "./forms/form-registry";
import { formObservations } from "./forms/form-observations";
import { measurementsFromVitals } from "./vital-sign-codes";

/** The value column an observation fills, by its code's value type. */
export type ProjectedValue =
  | { readonly value: number }
  | { readonly valueText: string }
  | { readonly valueCode: string }
  | { readonly valueDate: string };

/**
 * One value a prontuário projects to `observations` when it is signed (spec 04, D5): a code of the
 * `observation_codes` catalog, its value and, when the code alone does not say what was measured,
 * a qualifier (the allergen of a prick test, the region of an ultrasound measurement). The unit
 * comes from the catalog.
 */
export type ObservationProjection = { readonly code: string; readonly qualifier: string | null } & ProjectedValue;

/**
 * The fields of a payload version that project: the form engine's fields with an
 * `observationCode`. The v1 payloads of before spec 04 project nothing (their vital signs live in
 * the record's `vital_signs`, and the legacy Clínica Geral `vitals` is never projected).
 */
function specialtyPayloadObservations(payload: SpecialtyPayload): readonly ObservationProjection[] {
  if (!("values" in payload)) {
    return [];
  }
  const definition = formDefinitionFor(payload.specialty, payload.schemaVersion);
  if (definition === null) {
    throw new Error(`No form definition for ${payload.specialty} v${payload.schemaVersion}`);
  }
  return formObservations(definition, payload.values);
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
