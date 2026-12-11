import type { BrMedicationCatalogItem } from "@/lib/catalogs/br-clinical-catalogs";
import type { PrescriptionCategory } from "@/lib/documents/prescription-issuance-policy";
import {
  durationFromText,
  MAX_PRESCRIPTION_DAYS,
  routeFromText,
  storedPrescriptionDurationSchema,
} from "@/lib/documents/prescription-posology";
import type {
  PrescriptionRoute,
  StructuredPrescriptionDuration,
} from "@/lib/documents/prescription-posology";
import { jsonObjectSchema } from "./api-schemas";

/** Prescription drafts of the documents panel: items being written, templates and titles. */

export type PrescriptionCategoryValue = PrescriptionCategory;
type PrescriptionUsageTypeValue = "USO_INTERNO" | "USO_EXTERNO";

const PRESCRIPTION_TITLES: Readonly<Record<PrescriptionCategoryValue, string>> = {
  SIMPLE: "Receituário Médico",
  ANTIMICROBIAL: "Receituário de Antimicrobianos",
  CONTROLLED_SPECIAL: "Receituário de Controle Especial",
};

export function defaultPrescriptionTitle(category: PrescriptionCategoryValue): string {
  return PRESCRIPTION_TITLES[category];
}

/** True for an empty title or one the form filled in itself, which a category change may replace. */
export function isDefaultPrescriptionTitle(title: string): boolean {
  return title.trim().length === 0 || Object.values(PRESCRIPTION_TITLES).includes(title);
}

export function isPrescriptionCategoryValue(
  value: string | null,
): value is PrescriptionCategoryValue {
  return value === "SIMPLE" || value === "ANTIMICROBIAL" || value === "CONTROLLED_SPECIAL";
}

export function readOptionalString(record: Record<string, unknown>, key: string): string | null {
  const value = record[key];
  return typeof value === "string" ? value : null;
}

export function readOptionalBoolean(record: Record<string, unknown>, key: string): boolean | null {
  const value = record[key];
  return typeof value === "boolean" ? value : null;
}

export function readStringArray(
  record: Record<string, unknown>,
  key: string,
): readonly string[] | null {
  const value = record[key];
  if (!Array.isArray(value)) {
    return null;
  }
  return value.filter((item): item is string => typeof item === "string" && item.trim().length > 0);
}

/**
 * One medication of the prescription being written (spec 03, D9). The Portaria 344
 * classification is never part of it: the server derives it again on every issuance.
 */
export interface PrescriptionItemDraft {
  readonly catalogId?: string;
  readonly medication: string;
  readonly dosage?: string;
  readonly pharmaceuticalForm?: string;
  readonly usageType?: PrescriptionUsageTypeValue;
  readonly route?: PrescriptionRoute;
  readonly frequency?: string;
  readonly duration?: StructuredPrescriptionDuration;
  readonly quantity?: string;
  readonly instructions?: string;
  readonly addToActiveMedications: boolean;
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

interface ReadDuration {
  readonly duration?: StructuredPrescriptionDuration;
  /** Earlier free text that states no structured duration, kept for the doctor to read. */
  readonly unreadText?: string;
}

/** A stored duration read as a structured one: earlier free text is understood when it can be. */
function structuredDurationOf(value: unknown): ReadDuration {
  const parsed = storedPrescriptionDurationSchema.safeParse(value);
  if (!parsed.success || parsed.data === undefined) {
    return {};
  }
  if (parsed.data.kind !== "TEXT") {
    return { duration: parsed.data };
  }
  const duration = durationFromText(parsed.data.text);
  return duration === null ? { unreadText: parsed.data.text.trim() } : { duration };
}

/** The item's instructions followed by the free text the form has no field for (review N11). */
function instructionsWithUnreadText(
  instructions: string | undefined,
  unread: readonly (readonly [label: string, text: string | undefined])[],
): string | undefined {
  const notes = unread.flatMap(([label, text]) =>
    text === undefined ? [] : [`${label}: ${text}.`],
  );
  const joined = [instructions, ...notes].filter((part) => part !== undefined).join(" ");
  return joined.length === 0 ? undefined : joined;
}

/**
 * An item from a kit, a favorite or an earlier prescription, read leniently: a free-text route
 * ("Via Oral") or duration ("7 dias") becomes its structured value. Text that states none is
 * moved to the item's instructions, so the doctor still reads it and can fill in the field.
 */
export function prescriptionItemFromRecord(
  record: Readonly<Record<string, unknown>>,
): PrescriptionItemDraft | null {
  const medication = nonEmptyString(record.medication);
  if (medication === undefined) {
    return null;
  }
  const catalogId = nonEmptyString(record.catalogId);
  const dosage = nonEmptyString(record.dosage);
  const pharmaceuticalForm = nonEmptyString(record.pharmaceuticalForm);
  const usageType =
    record.usageType === "USO_INTERNO" || record.usageType === "USO_EXTERNO"
      ? record.usageType
      : undefined;
  const routeText = nonEmptyString(record.route);
  const route = routeFromText(routeText) ?? undefined;
  const frequency = nonEmptyString(record.frequency);
  const { duration, unreadText: unreadDuration } = structuredDurationOf(record.duration);
  const quantity = nonEmptyString(record.quantity);
  const instructions = instructionsWithUnreadText(nonEmptyString(record.instructions), [
    ["Via", route === undefined ? routeText : undefined],
    ["Duração", unreadDuration],
  ]);
  return {
    medication,
    ...(catalogId !== undefined ? { catalogId } : {}),
    ...(dosage !== undefined ? { dosage } : {}),
    ...(pharmaceuticalForm !== undefined ? { pharmaceuticalForm } : {}),
    ...(usageType !== undefined ? { usageType } : {}),
    ...(route !== undefined ? { route } : {}),
    ...(frequency !== undefined ? { frequency } : {}),
    ...(duration !== undefined ? { duration } : {}),
    ...(quantity !== undefined ? { quantity } : {}),
    ...(instructions !== undefined ? { instructions } : {}),
    addToActiveMedications: record.addToActiveMedications !== false,
  };
}

/** The medications of a stored kit or prescription, each read leniently as an editable item. */
export function readPrescriptionItems(
  record: Record<string, unknown>,
  key: string,
): readonly PrescriptionItemDraft[] | null {
  const value = record[key];
  if (!Array.isArray(value)) {
    return null;
  }
  return value.flatMap((entry) => {
    const obj = jsonObjectSchema.safeParse(entry).data;
    const item = obj === undefined ? null : prescriptionItemFromRecord(obj);
    return item === null ? [] : [item];
  });
}

export type DurationKindValue = "" | StructuredPrescriptionDuration["kind"];

/** The item form's fields, as typed. */
export interface DraftPrescriptionItem {
  readonly medication: string;
  /** Set when picked from the catalog; dropped as soon as the text is edited. */
  readonly catalogId?: string | undefined;
  /** Kept from a repeated or favorite item; the form does not edit it. */
  readonly pharmaceuticalForm?: string | undefined;
  readonly dosage: string;
  readonly usageType: "" | PrescriptionUsageTypeValue;
  readonly route: "" | PrescriptionRoute;
  readonly frequency: string;
  readonly durationKind: DurationKindValue;
  readonly durationDays: string;
  readonly quantity: string;
  readonly instructions: string;
  readonly addToActiveMedications: boolean;
}

export const EMPTY_PRESCRIPTION_DRAFT: DraftPrescriptionItem = {
  medication: "",
  dosage: "",
  usageType: "",
  route: "",
  frequency: "",
  durationKind: "",
  durationDays: "",
  quantity: "",
  instructions: "",
  addToActiveMedications: true,
};

/** The form filled with an item, to edit it. */
export function draftFromItem(item: PrescriptionItemDraft): DraftPrescriptionItem {
  return {
    medication: item.medication,
    catalogId: item.catalogId,
    pharmaceuticalForm: item.pharmaceuticalForm,
    dosage: item.dosage ?? "",
    usageType: item.usageType ?? "",
    route: item.route ?? "",
    frequency: item.frequency ?? "",
    durationKind: item.duration?.kind ?? "",
    durationDays: item.duration?.kind === "DAYS" ? String(item.duration.days) : "",
    quantity: item.quantity ?? "",
    instructions: item.instructions ?? "",
    addToActiveMedications: item.addToActiveMedications,
  };
}

/** The form filled with the catalog's default posology, made structured. */
export function draftFromCatalog(entry: BrMedicationCatalogItem): DraftPrescriptionItem {
  const item = prescriptionItemFromRecord({
    medication: entry.name,
    catalogId: entry.id,
    dosage: entry.defaultDosage,
    route: entry.defaultRoute,
    frequency: entry.defaultFrequency,
    duration: entry.defaultDuration,
    quantity: entry.defaultQuantity,
    usageType: entry.usageType,
  });
  return item === null
    ? { ...EMPTY_PRESCRIPTION_DRAFT, medication: entry.name, catalogId: entry.id }
    : draftFromItem(item);
}

export type DraftItemResult =
  | { readonly ok: true; readonly item: PrescriptionItemDraft }
  | { readonly ok: false; readonly message: string };

const DAYS_PATTERN = /^\d{1,3}$/;

function durationOfDraft(
  draft: DraftPrescriptionItem,
): StructuredPrescriptionDuration | null | undefined {
  switch (draft.durationKind) {
    case "":
      return undefined;
    case "CONTINUOUS":
    case "AS_NEEDED":
      return { kind: draft.durationKind };
    case "DAYS": {
      const text = draft.durationDays.trim();
      const days = Number(text);
      return DAYS_PATTERN.test(text) && days >= 1 && days <= MAX_PRESCRIPTION_DAYS
        ? { kind: "DAYS", days }
        : null;
    }
  }
}

/** The item the form describes, or why it cannot be added yet. */
export function itemFromDraft(draft: DraftPrescriptionItem): DraftItemResult {
  if (draft.medication.trim().length === 0) {
    return { ok: false, message: "Informe o nome do medicamento antes de adicionar." };
  }
  const duration = durationOfDraft(draft);
  if (duration === null) {
    return { ok: false, message: `Informe a duração de 1 a ${MAX_PRESCRIPTION_DAYS} dias.` };
  }
  const item = prescriptionItemFromRecord({
    medication: draft.medication,
    catalogId: draft.catalogId,
    pharmaceuticalForm: draft.pharmaceuticalForm,
    dosage: draft.dosage,
    usageType: draft.usageType,
    route: draft.route,
    frequency: draft.frequency,
    quantity: draft.quantity,
    instructions: draft.instructions,
    addToActiveMedications: draft.addToActiveMedications,
  });
  if (item === null) {
    return { ok: false, message: "Informe o nome do medicamento antes de adicionar." };
  }
  return { ok: true, item: duration === undefined ? item : { ...item, duration } };
}
