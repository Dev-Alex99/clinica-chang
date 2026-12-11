import type { ObservationProjection } from "../consultation-observations";
import { codeList, isVisibleFor } from "./form-definition";
import type {
  FormDefinition,
  FormField,
  FormPatientContext,
  FormValue,
  FormValues,
} from "./form-definition";

/**
 * The observations a form's values project when the prontuário is signed (spec 04, D5): one row
 * per filled top-level field with an `observationCode` (one per answer of a multiple coded field).
 * Text, checklists, computed values and repeatable entries never project.
 */

function fieldObservations(
  field: FormField,
  value: FormValue | undefined,
): ObservationProjection[] {
  if (value === undefined || value === null) {
    return [];
  }
  switch (field.kind) {
    case "quantity":
      return field.observationCode !== undefined && typeof value === "number"
        ? [{ code: field.observationCode, value, qualifier: null }]
        : [];
    case "coded": {
      const code = field.observationCode;
      if (code === undefined) return [];
      const answers = typeof value === "string" ? [value] : codeList(value);
      return answers.map((answer) => ({ code, valueCode: answer, qualifier: null }));
    }
    case "date":
      return field.observationCode !== undefined && typeof value === "string"
        ? [{ code: field.observationCode, valueDate: value, qualifier: null }]
        : [];
    default:
      return [];
  }
}

export function formObservations(
  definition: FormDefinition,
  values: FormValues,
): ObservationProjection[] {
  return definition.sections.flatMap((section) =>
    section.fields.flatMap((field) => fieldObservations(field, values[field.id])),
  );
}

/** The top-level fields with an observation code (single-valued) that apply to the patient. */
export function observedFields(
  definition: FormDefinition,
  patient?: FormPatientContext,
): ReadonlyArray<{ readonly field: FormField; readonly observationCode: string }> {
  return definition.sections.flatMap((section) =>
    section.fields.flatMap((field) => {
      if (!isVisibleFor(section.visibility, patient) || !isVisibleFor(field.visibility, patient)) {
        return [];
      }
      const single =
        field.kind === "quantity" ||
        field.kind === "date" ||
        (field.kind === "coded" && field.multiple !== true);
      return single && field.observationCode !== undefined
        ? [{ field, observationCode: field.observationCode }]
        : [];
    }),
  );
}
