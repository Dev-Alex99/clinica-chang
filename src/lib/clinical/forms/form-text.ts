import { codeList, entryList } from "./form-definition";
import type { FormDefinition, FormField, FormValue, FormValues } from "./form-definition";
import { quantityBounds } from "./form-payload-schema";

/**
 * The filled fields of a form-engine payload as readable pt-BR lines (`Rótulo: valor`), in the
 * definition's order. Computed fields are never stored, so they never appear.
 */

const NUMBER_PT_BR = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 2 });

function isoDatePtBr(isoDate: string): string {
  const [year, month, day] = isoDate.split("-");
  return `${day ?? ""}/${month ?? ""}/${year ?? ""}`;
}

function labelsOf(ids: readonly string[], labels: ReadonlyMap<string, string>): string | null {
  return ids.length === 0 ? null : ids.map((id) => labels.get(id) ?? id).join(", ");
}

function filledLines(fields: readonly FormField[], values: FormValues): string[] {
  return fields.flatMap((field) => {
    const text = fieldText(field, values[field.id]);
    return text === null ? [] : [`${field.labelPt}: ${text}`];
  });
}

/** The text of one value, or `null` when the field is empty. */
function fieldText(field: FormField, value: FormValue | undefined): string | null {
  if (value === undefined || value === null) {
    return null;
  }
  switch (field.kind) {
    case "quantity":
      return typeof value === "number"
        ? `${NUMBER_PT_BR.format(value)} ${quantityBounds(field).unit}`.trimEnd()
        : null;
    case "coded":
      return labelsOf(
        typeof value === "string" ? [value] : codeList(value),
        new Map(field.options.map((option) => [option.code, option.labelPt])),
      );
    case "date":
      return typeof value === "string" ? isoDatePtBr(value) : null;
    case "text":
      return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
    case "checklist":
      return labelsOf(codeList(value), new Map(field.items.map((item) => [item.id, item.labelPt])));
    case "computed":
      return null;
    case "repeatable": {
      const entries = entryList(value)
        .map((entry) => filledLines(field.fields, entry).join("; "))
        .filter((text) => text.length > 0);
      return entries.length === 0
        ? null
        : entries.map((text, index) => `${index + 1}) ${text}`).join(" ");
    }
  }
}

export function formValuesLinesPtBr(definition: FormDefinition, values: FormValues): string[] {
  return filledLines(
    definition.sections.flatMap((section) => section.fields),
    values,
  );
}
