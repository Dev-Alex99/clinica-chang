import { z } from "zod";
import type { SpecialtyPayload } from "./clinical-schemas";
import { isVersionedPayload, versionedPayloadContent } from "./versioned-payload";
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
export type ObservationProjection = {
  readonly code: string;
  readonly qualifier: string | null;
} & ProjectedValue;

const projectionKey = { code: z.string().min(1), qualifier: z.string().nullable() };

/** A stored list of projections (`clinical_records.history_base`, review I4), validated on read. */
export const observationProjectionsSchema = z.array(
  z.union([
    z.object({ ...projectionKey, value: z.number() }).strict(),
    z.object({ ...projectionKey, valueText: z.string() }).strict(),
    z.object({ ...projectionKey, valueCode: z.string() }).strict(),
    z.object({ ...projectionKey, valueDate: z.string() }).strict(),
  ]),
);

/**
 * The fields of a payload version that project: the form engine's fields with an
 * `observationCode`, each measured wheal of an Alergologia v2 prick test (qualified by its
 * allergen). The v1 payloads of before spec 04 project nothing (their vital signs live in the
 * record's `vital_signs`, and the legacy Clínica Geral `vitals` is never projected).
 */
function specialtyPayloadObservations(payload: SpecialtyPayload): readonly ObservationProjection[] {
  return isVersionedPayload(payload) ? versionedPayloadContent(payload).observations() : [];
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
    ...measurementsFromVitals(record.vitalSigns).map(({ code, value }) => ({
      code,
      value,
      qualifier: null,
    })),
    ...specialtyPayloadObservations(record.specialtyPayload),
  ];
}
