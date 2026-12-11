import type { ControlledClassification } from "@/lib/catalogs/controlled-substances";
import {
  findControlledSubstances,
  mentionsAntimicrobial,
} from "@/lib/catalogs/medication-classification";
import type { PrescriptionSafetyAlert } from "@/lib/clinical/prescription-safety";

/**
 * The free text a prescription prints besides the item names: the body ("Orientações
 * Gerais", or the whole prescription when there are no items) and each item's printed
 * details. The issuance policy evaluates it with the same Portaria 344, RDC 471 and safety
 * rules as the items, so nothing reaches the PDF unexamined (fail closed).
 */

/** The printed details of an item, as the PDF renders them next to its name. */
export interface PrescriptionItemPrintedText {
  readonly medication: string;
  readonly dosage?: string | undefined;
  readonly pharmaceuticalForm?: string | undefined;
  readonly route?: string | undefined;
  readonly frequency?: string | undefined;
  readonly instructions?: string | undefined;
}

/** One line per prescribed thing: a body or field is split on line breaks and semicolons. */
function segmentsOf(text: string | undefined): string[] {
  return (text ?? "")
    .split(/[\n\r;]+/)
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0);
}

/**
 * Every printed free-text segment, deduplicated, without the segments that repeat an
 * item name verbatim (the item already stands for them).
 */
export function printedFreeTextOf(
  body: string | undefined,
  items: readonly PrescriptionItemPrintedText[],
): readonly string[] {
  const itemNames = new Set(items.map((item) => item.medication.trim()));
  const segments = [
    ...segmentsOf(body),
    ...items.flatMap((item) => [
      ...segmentsOf(item.dosage),
      ...segmentsOf(item.pharmaceuticalForm),
      ...segmentsOf(item.route),
      ...segmentsOf(item.frequency),
      ...segmentsOf(item.instructions),
    ]),
  ];
  return [...new Set(segments)].filter((segment) => !itemNames.has(segment));
}

/** The controlled substances named in the free text, once per DCB. */
export function controlledSubstancesInFreeText(
  freeText: readonly string[],
): readonly ControlledClassification[] {
  const byDcb = new Map<string, ControlledClassification>();
  for (const substance of freeText.flatMap((segment) => findControlledSubstances(segment))) {
    if (!byDcb.has(substance.substanceDcb)) {
      byDcb.set(substance.substanceDcb, substance);
    }
  }
  return [...byDcb.values()];
}

export function freeTextNamesAntimicrobial(freeText: readonly string[]): boolean {
  return freeText.some(mentionsAntimicrobial);
}

/**
 * Duplicate therapy compares active ingredients, which free text does not isolate (two
 * items sharing "1 comprimido" would read as a duplicate). Those alerts are WARNINGs and
 * never block, so dropping the ones raised by free text cannot let a CRITICAL alert through.
 */
export function withoutFreeTextDuplicates(
  alerts: readonly PrescriptionSafetyAlert[],
  freeText: readonly string[],
): PrescriptionSafetyAlert[] {
  const segments = new Set(freeText);
  return alerts.filter(
    (alert) =>
      alert.kind !== "DUPLICATE_THERAPY" ||
      (!segments.has(alert.medicationName) && !segments.has(alert.conflictingWith)),
  );
}
