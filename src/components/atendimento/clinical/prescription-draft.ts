import type { PrescriptionCategory } from "@/lib/documents/prescription-issuance-policy";
import { jsonObjectSchema } from "./api-schemas";
import type { PrescriptionItemDto } from "./api-schemas";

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

export function isPrescriptionCategoryValue(value: string | null): value is PrescriptionCategoryValue {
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

export function readStringArray(record: Record<string, unknown>, key: string): readonly string[] | null {
  const value = record[key];
  if (!Array.isArray(value)) {
    return null;
  }
  return value.filter((item): item is string => typeof item === "string" && item.trim().length > 0);
}

export function readPrescriptionItems(
  record: Record<string, unknown>,
  key: string,
): readonly PrescriptionItemDto[] | null {
  const value = record[key];
  if (!Array.isArray(value)) {
    return null;
  }
  const result: PrescriptionItemDto[] = [];
  for (const entry of value) {
    const obj = jsonObjectSchema.safeParse(entry).data;
    if (typeof obj?.medication !== "string" || obj.medication.trim().length === 0) {
      continue;
    }
    const item: {
      medication: string;
      catalogId?: string;
      dosage?: string;
      pharmaceuticalForm?: string;
      usageType?: PrescriptionUsageTypeValue;
      route?: string;
      frequency?: string;
      duration?: string;
      quantity?: string;
      instructions?: string;
    } = {
      medication: obj.medication.trim(),
    };
    if (typeof obj.catalogId === "string" && obj.catalogId.length > 0) item.catalogId = obj.catalogId;
    if (typeof obj.dosage === "string" && obj.dosage.trim().length > 0) item.dosage = obj.dosage;
    if (typeof obj.pharmaceuticalForm === "string" && obj.pharmaceuticalForm.trim().length > 0)
      item.pharmaceuticalForm = obj.pharmaceuticalForm;
    if (obj.usageType === "USO_INTERNO" || obj.usageType === "USO_EXTERNO")
      item.usageType = obj.usageType;
    if (typeof obj.route === "string" && obj.route.trim().length > 0) item.route = obj.route;
    if (typeof obj.frequency === "string" && obj.frequency.trim().length > 0)
      item.frequency = obj.frequency;
    if (typeof obj.duration === "string" && obj.duration.trim().length > 0)
      item.duration = obj.duration;
    if (typeof obj.quantity === "string" && obj.quantity.trim().length > 0)
      item.quantity = obj.quantity;
    if (typeof obj.instructions === "string" && obj.instructions.trim().length > 0)
      item.instructions = obj.instructions;
    result.push(item);
  }
  return result;
}

export interface DraftPrescriptionItem {
  readonly medication: string;
  /** Set when picked from the catalog; dropped as soon as the text is edited. */
  readonly catalogId?: string | undefined;
  readonly dosage: string;
  readonly usageType: "" | PrescriptionUsageTypeValue;
  readonly route: string;
  readonly frequency: string;
  readonly duration: string;
  readonly quantity: string;
  readonly instructions: string;
}

export const EMPTY_PRESCRIPTION_DRAFT: DraftPrescriptionItem = {  medication: "",
  dosage: "",
  usageType: "",
  route: "",
  frequency: "",
  duration: "",
  quantity: "",
  instructions: "",
};

export function toCleanPrescriptionItem(draft: DraftPrescriptionItem): PrescriptionItemDto {
  const item: {
    medication: string;
    catalogId?: string;
    dosage?: string;
    usageType?: PrescriptionUsageTypeValue;
    route?: string;
    frequency?: string;
    duration?: string;
    quantity?: string;
    instructions?: string;
  } = {
    medication: draft.medication.trim(),
  };
  if (draft.catalogId !== undefined) item.catalogId = draft.catalogId;
  if (draft.dosage.trim().length > 0) item.dosage = draft.dosage.trim();
  if (draft.usageType === "USO_INTERNO" || draft.usageType === "USO_EXTERNO") {
    item.usageType = draft.usageType;
  }
  if (draft.route.trim().length > 0) item.route = draft.route.trim();
  if (draft.frequency.trim().length > 0) item.frequency = draft.frequency.trim();
  if (draft.duration.trim().length > 0) item.duration = draft.duration.trim();
  if (draft.quantity.trim().length > 0) item.quantity = draft.quantity.trim();
  if (draft.instructions.trim().length > 0) item.instructions = draft.instructions.trim();
  return item;
}
