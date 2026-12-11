import { isPrintableControlledForm } from "@/lib/catalogs/controlled-substances";
import type { ControlledClassification } from "@/lib/catalogs/controlled-substances";
import { classifyPrescribedMedication } from "@/lib/catalogs/medication-classification";
import { freeTextNamesAntimicrobial, printedFreeTextOf } from "./prescription-free-text";
import type { PrescriptionItemPrintedText } from "./prescription-free-text";
import type { BlockedControlledItem, PrescriptionCategory } from "./prescription-issuance-policy";

/**
 * Spec 03, D9: which printed prescription each medication goes on. Pure and shared by the
 * prescription builder (the summary before issuing) and the server (grouped issuance), so
 * both split the same way. The issuance policy still checks every group it is given.
 */

/** What grouping reads of an item: its name, catalog pick and printed details. */
export interface GroupablePrescriptionItem extends PrescriptionItemPrintedText {
  readonly catalogId?: string | undefined;
}

export interface ClassifiedGroupableItem {
  readonly catalogId: string | null;
  readonly controlled: ControlledClassification | null;
  readonly category: PrescriptionCategory;
}

/** The catalog entry, the Portaria 344 classification and the category one item calls for. */
export function classifyPrescriptionItem(item: GroupablePrescriptionItem): ClassifiedGroupableItem {
  const { catalogItem, controlled, isAntimicrobial } = classifyPrescribedMedication(
    item.medication,
    item.catalogId,
  );
  const category: PrescriptionCategory =
    controlled !== null ? "CONTROLLED_SPECIAL" : isAntimicrobial ? "ANTIMICROBIAL" : "SIMPLE";
  return { catalogId: catalogItem?.id ?? null, controlled, category };
}

/** A medication whose required form the system cannot print (Notificação de Receita, etc.). */
export function isBlockedClassification(
  controlled: ControlledClassification | null,
): controlled is ControlledClassification {
  return controlled !== null && !isPrintableControlledForm(controlled.requiredForm);
}

export interface PrescriptionGroup {
  readonly category: PrescriptionCategory;
  /** Indexes in the items given to `groupPrescriptionItems`. */
  readonly itemIndexes: readonly number[];
  /** The general instructions are printed on this prescription. */
  readonly carriesBody: boolean;
}

export interface PrescriptionGrouping {
  /** The other medications first, then the Receita de Controle Especial. */
  readonly groups: readonly PrescriptionGroup[];
  /** Items that need a VISA talonário: never printed, never part of a group. */
  readonly blocked: readonly BlockedControlledItem[];
}

export interface PrescriptionGroupingOptions {
  /** The general instructions ("Orientações Gerais"). */
  readonly body?: string | undefined;
  /** The doctor marks the other medications as an antimicrobial the catalog does not know. */
  readonly markAsAntimicrobial?: boolean | undefined;
}

/**
 * Pending clinical validation (docs/02 §3.1.1): C1/C5 items go on their own Receita de
 * Controle Especial; every other item shares one prescription, antimicrobial (RDC 471) when
 * any of them, its printed details or the instructions it carries name an antimicrobial.
 * The general instructions go on that prescription, or on the RCE when it is the only one.
 */
export function groupPrescriptionItems(
  items: readonly GroupablePrescriptionItem[],
  options: PrescriptionGroupingOptions = {},
): PrescriptionGrouping {
  const classified = items.map(classifyPrescriptionItem);
  const blocked: BlockedControlledItem[] = [];
  const controlledIndexes: number[] = [];
  const otherIndexes: number[] = [];
  classified.forEach(({ controlled, category }, itemIndex) => {
    if (isBlockedClassification(controlled)) {
      const medication = items[itemIndex]?.medication ?? "";
      blocked.push({
        itemIndex,
        medication,
        list: controlled.list,
        requiredForm: controlled.requiredForm,
      });
    } else if (category === "CONTROLLED_SPECIAL") {
      controlledIndexes.push(itemIndex);
    } else {
      otherIndexes.push(itemIndex);
    }
  });

  const body = options.body?.trim() ?? "";
  const othersCarryBody = otherIndexes.length > 0 || controlledIndexes.length === 0;
  const groups: PrescriptionGroup[] = [];
  if (otherIndexes.length > 0 || (controlledIndexes.length === 0 && body.length > 0)) {
    const otherItems = otherIndexes.flatMap((index) => items[index] ?? []);
    const namesAntimicrobial =
      options.markAsAntimicrobial === true ||
      otherIndexes.some((index) => classified[index]?.category === "ANTIMICROBIAL") ||
      freeTextNamesAntimicrobial(printedFreeTextOf(body, otherItems));
    groups.push({
      category: namesAntimicrobial ? "ANTIMICROBIAL" : "SIMPLE",
      itemIndexes: otherIndexes,
      carriesBody: true,
    });
  }
  if (controlledIndexes.length > 0) {
    groups.push({
      category: "CONTROLLED_SPECIAL",
      itemIndexes: controlledIndexes,
      carriesBody: !othersCarryBody,
    });
  }
  return { groups, blocked };
}
