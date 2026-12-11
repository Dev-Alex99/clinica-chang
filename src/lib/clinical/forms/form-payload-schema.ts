import { z } from "zod";
import { OBSERVATION_CODE_SEEDS } from "../observation-codes";
import { versionedPayloadSchema } from "../specialty-payload-union";
import { isVisibleFor } from "./form-definition";
import type {
  FormDefinition,
  FormField,
  FormPatientContext,
  FormValue,
  FormValues,
  QuantityField,
  Visibility,
} from "./form-definition";

/**
 * The compiler of a form definition (spec 04, D5): the Zod schema of its `values`, with the ranges
 * of the `observation_codes` catalog. Every message is pt-BR and names the field. Given the
 * patient, a field that does not apply to them (age, sex) is refused when it carries a value.
 */

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const NUMBER_PT_BR = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 2 });
/** How a UCUM unit reads in a message or beside an input. */
const UNIT_DISPLAY: Readonly<Record<string, string>> = {
  "mm[Hg]": "mmHg",
  Cel: "°C",
  a: "anos",
  d: "dias",
  // A count (pregnancies, births) has no unit to show.
  "{#}": "",
};

export const HIDDEN_FIELD_MESSAGE = "Campo não se aplica a este paciente.";
const UNKNOWN_FIELD_MESSAGE = "Campo não existe neste formulário.";

export interface QuantityBounds {
  readonly unit: string;
  readonly min: number;
  readonly max: number;
  readonly decimals: number;
}

const CATALOG_QUANTITIES: ReadonlyMap<string, QuantityBounds> = new Map(
  OBSERVATION_CODE_SEEDS.flatMap((seed) =>
    seed.valueType === "QUANTITY" &&
    seed.ucum !== null &&
    seed.minPlausible !== null &&
    seed.maxPlausible !== null
      ? [
          [
            seed.code,
            {
              unit: UNIT_DISPLAY[seed.ucum] ?? seed.ucum,
              min: seed.minPlausible,
              max: seed.maxPlausible,
              decimals: seed.decimals ?? 2,
            },
          ] as const,
        ]
      : [],
  ),
);

/** The unit, range and decimals of a quantity field: its catalog code's, or its own. */
export function quantityBounds(field: QuantityField): QuantityBounds {
  if (field.observationCode === undefined) {
    return { unit: field.unit, min: field.min, max: field.max, decimals: field.decimals };
  }
  const bounds = CATALOG_QUANTITIES.get(field.observationCode);
  if (bounds === undefined) {
    throw new Error(
      `Observation code ${field.observationCode} is not a QUANTITY code of the catalog`,
    );
  }
  return bounds;
}

function roundTo(value: number, decimals: number): number {
  const text = String(value);
  if (text.includes("e")) {
    const factor = 10 ** decimals;
    return Math.round(value * factor) / factor;
  }
  return Number(`${Math.round(Number(`${text}e${decimals}`))}e-${decimals}`);
}

function isCalendarDate(value: string): boolean {
  if (!ISO_DATE_REGEX.test(value)) {
    return false;
  }
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(value);
}

function isStringList(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

type Report = (message: string, path?: readonly (string | number)[]) => void;

/** One list of codes (coded `multiple`, checklist): all known, none repeated. */
function parseCodeList(
  raw: unknown,
  known: readonly string[],
  label: string,
  invalid: string,
  repeated: string,
  report: Report,
): readonly string[] | undefined {
  if (!isStringList(raw) || raw.some((code) => !known.includes(code))) {
    report(`${label}: ${invalid}.`);
    return undefined;
  }
  if (new Set(raw).size !== raw.length) {
    report(`${label}: ${repeated}.`);
    return undefined;
  }
  return [...raw];
}

/** The validated value of one field (`raw` is neither `undefined` nor `null`), or `undefined` with issues reported. */
function parseFieldValue(
  field: FormField,
  raw: unknown,
  patient: FormPatientContext | undefined,
  report: Report,
): FormValue | undefined {
  const label = field.labelPt;
  switch (field.kind) {
    case "quantity": {
      const { unit, min, max, decimals } = quantityBounds(field);
      if (typeof raw !== "number" || !Number.isFinite(raw)) {
        report(`${label} deve ser um número.`);
        return undefined;
      }
      if (raw < min || raw > max) {
        report(
          `${label} deve estar entre ${NUMBER_PT_BR.format(min)} e ${NUMBER_PT_BR.format(max)}${unit === "" ? "" : ` ${unit}`}.`,
        );
        return undefined;
      }
      if (decimals === 0 && !Number.isInteger(raw)) {
        report(`${label} deve ser um número inteiro.`);
        return undefined;
      }
      return roundTo(raw, decimals);
    }
    case "coded": {
      const codes = field.options.map((option) => option.code);
      if (field.multiple === true) {
        return parseCodeList(raw, codes, label, "opção inválida", "opção repetida", report);
      }
      if (typeof raw !== "string" || !codes.includes(raw)) {
        report(`${label}: opção inválida.`);
        return undefined;
      }
      return raw;
    }
    case "date":
      if (typeof raw !== "string" || !isCalendarDate(raw)) {
        report(`${label} deve ser uma data válida (AAAA-MM-DD).`);
        return undefined;
      }
      return raw;
    case "text": {
      if (typeof raw !== "string") {
        report(`${label} deve ser um texto.`);
        return undefined;
      }
      const trimmed = raw.trim();
      if (trimmed.length > field.maxLength) {
        report(`${label} deve ter no máximo ${field.maxLength} caracteres.`);
        return undefined;
      }
      return trimmed.length === 0 ? null : trimmed;
    }
    case "checklist":
      return parseCodeList(
        raw,
        field.items.map((item) => item.id),
        label,
        "item inválido",
        "item repetido",
        report,
      );
    case "computed":
      report(`${label} é calculado e não é salvo.`);
      return undefined;
    case "repeatable": {
      if (!Array.isArray(raw)) {
        report(`${label} deve ser uma lista.`);
        return undefined;
      }
      if (raw.length > field.maxItems) {
        report(`${label} permite no máximo ${field.maxItems} itens.`);
        return undefined;
      }
      const entries: FormValues[] = [];
      raw.forEach((entry: unknown, index) => {
        const parsed = parseValues(field.fields, entry, patient, (message, path = []) =>
          report(message, [index, ...path]),
        );
        if (parsed !== undefined) entries.push(parsed);
      });
      return entries.length === raw.length ? entries : undefined;
    }
  }
}

/** The values of a list of fields (a form's sections, or one repeatable entry). */
function parseValues(
  fields: readonly FormField[],
  raw: unknown,
  patient: FormPatientContext | undefined,
  report: Report,
  visibilityOf: (field: FormField) => readonly (Visibility | undefined)[] = () => [],
): FormValues | undefined {
  if (!isRecord(raw)) {
    report("Valores do formulário inválidos.");
    return undefined;
  }
  const byId = new Map(fields.map((field) => [field.id, field]));
  const values: Record<string, FormValue> = {};
  let valid = true;
  for (const [id, value] of Object.entries(raw)) {
    const field = byId.get(id);
    const fieldReport: Report = (message, path = []) => {
      valid = false;
      report(message, [id, ...path]);
    };
    if (field === undefined) {
      fieldReport(UNKNOWN_FIELD_MESSAGE);
      continue;
    }
    if (value === undefined) {
      continue;
    }
    if (value === null && field.kind !== "computed") {
      values[id] = null;
      continue;
    }
    const rules = [...visibilityOf(field), field.visibility];
    if (!rules.every((rule) => isVisibleFor(rule, patient))) {
      fieldReport(HIDDEN_FIELD_MESSAGE);
      continue;
    }
    const parsed = parseFieldValue(field, value, patient, fieldReport);
    if (parsed !== undefined) {
      values[id] = parsed;
    }
  }
  return valid ? values : undefined;
}

/**
 * The schema of a form's `values`. Without `patient` it checks the shape only (the API boundary);
 * with it, a value in a field that does not apply to the patient is refused.
 */
export function formValuesSchema(
  definition: FormDefinition,
  patient?: FormPatientContext,
): z.ZodEffects<z.ZodType<unknown>, FormValues, unknown> {
  const fields = definition.sections.flatMap((section) => section.fields);
  const sectionVisibility = new Map(
    definition.sections.flatMap((section) =>
      section.fields.map((field) => [field.id, section.visibility] as const),
    ),
  );
  return z.custom<unknown>().transform((raw, ctx): FormValues => {
    const parsed = parseValues(
      fields,
      raw,
      patient,
      (message, path = []) =>
        ctx.addIssue({ code: z.ZodIssueCode.custom, message, path: [...path] }),
      (field) => [sectionVisibility.get(field.id)],
    );
    return parsed ?? z.NEVER;
  });
}

/** The schema of a form's whole payload: `{ specialty, schemaVersion, values }`. */
export function formPayloadSchema<Key extends FormDefinition["key"], Version extends number>(
  definition: FormDefinition<Key, Version>,
  patient?: FormPatientContext,
) {
  return versionedPayloadSchema(
    definition.key,
    definition.version,
    formValuesSchema(definition, patient),
  );
}
