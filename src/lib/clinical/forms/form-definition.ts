import type { BiologicalSex } from "@/db/schema/enums";
import type { CalculatorId } from "../calculators/calculator-registry";
import type { MedicalFormKey } from "../specialty-form-key";

/**
 * Data-driven clinical forms (spec 04, D5; ADR 0005): a form is a versioned definition in the
 * repository that one renderer paints and one compiler (`formPayloadSchema`) validates. A published
 * definition never changes: a change is a new version, and old versions stay to read what was
 * signed. This module has no server dependencies so client components can import it.
 */

/** Who a field or section applies to; every bound is inclusive and a missing bound is open. */
export interface Visibility {
  readonly minAgeDays?: number;
  readonly maxAgeDays?: number;
  readonly sex?: BiologicalSex;
  /** The patient's sex is one of these (e.g. every sex but `MALE` for gyneco-obstetric fields). */
  readonly sexes?: readonly BiologicalSex[];
}

export interface CodedOption {
  readonly code: string;
  readonly labelPt: string;
}

export interface ChecklistItem {
  readonly id: string;
  readonly labelPt: string;
}

interface FieldBase {
  /** Key of the value in `specialty_payload.values`; unique within its section list or repeatable. */
  readonly id: string;
  readonly labelPt: string;
  readonly visibility?: Visibility;
}

/** A measured number. With `observationCode` its unit, decimals and range come from the catalog. */
export type QuantityField =
  | (FieldBase & { readonly kind: "quantity"; readonly observationCode: string })
  | (FieldBase & {
      readonly kind: "quantity";
      readonly observationCode?: undefined;
      readonly unit: string;
      readonly min: number;
      readonly max: number;
      readonly decimals: number;
    });

export interface CodedField extends FieldBase {
  readonly kind: "coded";
  readonly observationCode?: string;
  readonly options: readonly CodedOption[];
  readonly multiple?: boolean;
}

/** A calendar date, `AAAA-MM-DD`. */
export interface DateField extends FieldBase {
  readonly kind: "date";
  readonly observationCode?: string;
}

/** Free text. `copyForward` lets the doctor bring it from the last consultation (spec 03, D7). */
export interface TextField extends FieldBase {
  readonly kind: "text";
  readonly maxLength: number;
  readonly copyForward: boolean;
  readonly multiline?: boolean;
  readonly placeholderPt?: string;
}

/** Items the doctor ticks; the value is the list of ticked item ids. */
export interface ChecklistField extends FieldBase {
  readonly kind: "checklist";
  readonly items: readonly ChecklistItem[];
}

/**
 * A value computed from other fields by a registered calculator; shown, never stored. `inputs`
 * maps each calculator input to the id of the field that feeds it.
 */
export interface ComputedField extends FieldBase {
  readonly kind: "computed";
  readonly compute: CalculatorId;
  readonly inputs: Readonly<Record<string, string>>;
}

/** A list of entries of the same sub-fields (e.g. previous pregnancies). */
export interface RepeatableField extends FieldBase {
  readonly kind: "repeatable";
  readonly fields: readonly FormField[];
  readonly maxItems: number;
}

export type FormField =
  | QuantityField
  | CodedField
  | DateField
  | TextField
  | ChecklistField
  | ComputedField
  | RepeatableField;

export type FormFieldKind = FormField["kind"];

export interface FormSection {
  readonly id: string;
  readonly titlePt: string;
  readonly visibility?: Visibility;
  readonly fields: readonly FormField[];
}

export interface FormDefinition<Key extends MedicalFormKey = MedicalFormKey, Version extends number = number> {
  readonly key: Key;
  /** Pinned into `specialty_payload.schemaVersion` when the prontuário is created. */
  readonly version: Version;
  readonly sections: readonly FormSection[];
}

/** A stored value: a number, a text/date/code, a list of codes or item ids, or repeated entries. */
export type FormValue = number | string | readonly string[] | readonly FormValues[] | null;

export interface FormValues {
  readonly [fieldId: string]: FormValue | undefined;
}

/** The codes or item ids of a list value (coded `multiple`, checklist); `[]` for anything else. */
export function codeList(value: FormValue | undefined): readonly string[] {
  if (typeof value !== "object" || value === null) {
    return [];
  }
  const codes: string[] = [];
  for (const item of value) {
    if (typeof item === "string") codes.push(item);
  }
  return codes;
}

/** The entries of a repeatable value; `[]` for anything else. */
export function entryList(value: FormValue | undefined): readonly FormValues[] {
  if (typeof value !== "object" || value === null) {
    return [];
  }
  const entries: FormValues[] = [];
  for (const item of value) {
    if (typeof item !== "string") entries.push(item);
  }
  return entries;
}

/** What visibility rules read about the patient, on the day of the consultation. */
export interface FormPatientContext {
  readonly ageDays: number;
  readonly sex: BiologicalSex;
}

const MS_PER_DAY = 86_400_000;

function calendarDateInBahia(at: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Bahia" }).format(at);
}

/** Whole days from the birth date to `at`'s calendar day in America/Bahia. */
export function ageInDays(birthDate: string, at: Date): number {
  return Math.round((Date.parse(calendarDateInBahia(at)) - Date.parse(birthDate)) / MS_PER_DAY);
}

export function formPatientContext(birthDate: string, sex: BiologicalSex, at: Date): FormPatientContext {
  return { ageDays: ageInDays(birthDate, at), sex };
}

/** Whether a rule applies to the patient; without a patient every field is shown. */
export function isVisibleFor(visibility: Visibility | undefined, patient: FormPatientContext | undefined): boolean {
  if (visibility === undefined || patient === undefined) {
    return true;
  }
  if (visibility.minAgeDays !== undefined && patient.ageDays < visibility.minAgeDays) {
    return false;
  }
  if (visibility.maxAgeDays !== undefined && patient.ageDays > visibility.maxAgeDays) {
    return false;
  }
  if (visibility.sexes !== undefined && !visibility.sexes.includes(patient.sex)) {
    return false;
  }
  return visibility.sex === undefined || visibility.sex === patient.sex;
}

/** Every top-level field of a definition with its section's visibility (repeatable sub-fields stay nested). */
export function definitionFields(
  definition: FormDefinition,
): ReadonlyArray<{ readonly field: FormField; readonly section: FormSection }> {
  return definition.sections.flatMap((section) => section.fields.map((field) => ({ field, section })));
}

/** Every field, repeatable sub-fields included, depth first. */
export function allFields(fields: readonly FormField[]): FormField[] {
  return fields.flatMap((field) => (field.kind === "repeatable" ? [field, ...allFields(field.fields)] : [field]));
}
