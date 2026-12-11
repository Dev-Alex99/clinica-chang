import type { ClinicalTemplateCategory } from "@/db/schema/enums";
import {
  PSYCHOLOGY_SESSION_FIELD_LABELS,
  PSYCHOLOGY_SESSION_TEXT_FIELDS,
} from "@/lib/templates/template-content";
import { jsonObjectSchema } from "../clinical/api-schemas";

/**
 * The editable fields of each template category, as "Meus modelos" shows them. Edits are merged
 * onto the stored content, so keys a category keeps but the page does not edit survive.
 */

export type TemplateFieldKind = "text" | "textarea" | "lines" | "section";

export interface TemplateFieldSpec {
  /** Path inside `content`, e.g. `["item", "dosage"]`. */
  readonly path: readonly string[];
  readonly label: string;
  readonly kind: TemplateFieldKind;
}

const DOCUMENT_BODY: TemplateFieldSpec = { path: ["body"], label: "Orientações / texto do documento", kind: "textarea" };

export const TEMPLATE_FIELDS: Readonly<Record<ClinicalTemplateCategory, readonly TemplateFieldSpec[]>> = {
  PRESCRIPTION: [DOCUMENT_BODY],
  PRESCRIPTION_ITEM: [
    { path: ["item", "medication"], label: "Medicamento", kind: "text" },
    { path: ["item", "dosage"], label: "Dose", kind: "text" },
    { path: ["item", "frequency"], label: "Frequência", kind: "text" },
    { path: ["item", "duration"], label: "Duração", kind: "text" },
    { path: ["item", "quantity"], label: "Quantidade", kind: "text" },
    { path: ["item", "instructions"], label: "Instruções", kind: "textarea" },
  ],
  EXAM_REQUEST: [{ path: ["exams"], label: "Exames (um por linha)", kind: "lines" }, DOCUMENT_BODY],
  MEDICAL_CERTIFICATE: [{ path: ["purpose"], label: "Finalidade", kind: "text" }, DOCUMENT_BODY],
  ULTRASOUND_REPORT: [
    { path: ["examTitle"], label: "Título do exame", kind: "text" },
    { path: ["findings"], label: "Achados (um por linha)", kind: "lines" },
    { path: ["impression"], label: "Impressão diagnóstica", kind: "textarea" },
  ],
  SOAP_SNIPPET: [
    { path: ["section"], label: "Seção", kind: "section" },
    { path: ["text"], label: "Texto do trecho", kind: "textarea" },
  ],
  PSYCHOLOGY_SESSION: PSYCHOLOGY_SESSION_TEXT_FIELDS.map((field) => ({
    path: ["fields", field],
    label: PSYCHOLOGY_SESSION_FIELD_LABELS[field],
    kind: "textarea" as const,
  })),
};

type JsonObject = Readonly<Record<string, unknown>>;

function childObject(value: unknown): JsonObject {
  return jsonObjectSchema.safeParse(value).data ?? {};
}

function valueAt(content: JsonObject, path: readonly string[]): unknown {
  const [head, ...rest] = path;
  if (head === undefined) {
    return content;
  }
  return rest.length === 0 ? content[head] : valueAt(childObject(content[head]), rest);
}

function withValueAt(content: JsonObject, path: readonly string[], value: unknown): JsonObject {
  const [head, ...rest] = path;
  if (head === undefined) {
    return content;
  }
  return { ...content, [head]: rest.length === 0 ? value : withValueAt(childObject(content[head]), rest, value) };
}

/** The field as the form edits it: plain text, or one entry per line for lists. */
export function readField(content: JsonObject, spec: TemplateFieldSpec): string {
  const value = valueAt(content, spec.path);
  if (spec.kind === "lines") {
    return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string").join("\n") : "";
  }
  return typeof value === "string" ? value : "";
}

export function writeField(content: JsonObject, spec: TemplateFieldSpec, text: string): JsonObject {
  if (spec.kind === "lines") {
    const entries = text
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    return withValueAt(content, spec.path, entries);
  }
  return withValueAt(content, spec.path, text);
}

/** Medications of a kit, listed read-only: a kit's items are edited in the prescription builder. */
export function kitMedications(content: JsonObject): readonly string[] {
  const items = content.items;
  if (!Array.isArray(items)) {
    return [];
  }
  return items.flatMap((item) => {
    const medication = childObject(item).medication;
    return typeof medication === "string" ? [medication] : [];
  });
}

/** The starting content of a new template of the categories "Meus modelos" creates. */
export function emptyContentOf(category: ClinicalTemplateCategory): JsonObject {
  switch (category) {
    case "SOAP_SNIPPET":
      return { section: "ANY", text: "" };
    case "PSYCHOLOGY_SESSION":
      return { fields: {} };
    default:
      return {};
  }
}
