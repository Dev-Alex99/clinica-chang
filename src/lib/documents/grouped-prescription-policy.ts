import type { PrescriptionSafetyAlert } from "@/lib/clinical/prescription-safety";
import { groupPrescriptionItems } from "./prescription-grouping";
import {
  assessPrescriptionLegality,
  formRequiredRejection,
  reviewPrescriptionSafety,
} from "./prescription-issuance-policy";
import type {
  ClassifiedPrescriptionItem,
  OverriddenAlert,
  PrescriptionCategory,
  PrescriptionIssuanceFacts,
  PrescriptionIssuanceItem,
  PrescriptionIssuanceRejection,
  PrescriptionSafetyOverride,
  PrescriptionSafetyReview,
} from "./prescription-issuance-policy";

/**
 * Grouped issuance (spec 03, D9): one request, one printed prescription per group of
 * `groupPrescriptionItems`. The Portaria 344 / RDC 471 policy runs on each group and the
 * safety review on every item together, so an interaction across prescriptions is seen
 * and one override covers them all. Pure, like the single-document policy.
 */

export interface GroupedPrescriptionRequest {
  readonly items: readonly PrescriptionIssuanceItem[];
  /** The general instructions; printed on the group that carries them. */
  readonly body?: string | undefined;
  /** The doctor marks the other medications as an antimicrobial the catalog does not know. */
  readonly markAsAntimicrobial?: boolean | undefined;
  readonly safetyOverride?: PrescriptionSafetyOverride | undefined;
}

export interface GroupedPrescriptionDocument {
  readonly category: PrescriptionCategory;
  /** Indexes in the request's items, in print order. */
  readonly itemIndexes: readonly number[];
  readonly carriesBody: boolean;
  /** Index-aligned with `itemIndexes`. */
  readonly classifiedItems: readonly ClassifiedPrescriptionItem[];
}

export type GroupedPrescriptionDecision =
  | {
      readonly outcome: "ISSUE";
      readonly documents: readonly GroupedPrescriptionDocument[];
      /** The review of every item together, stored on each document. */
      readonly safetyReview: PrescriptionSafetyReview;
      readonly overriddenAlerts: readonly OverriddenAlert[];
    }
  | { readonly outcome: "REJECT"; readonly rejection: PrescriptionIssuanceRejection }
  | { readonly outcome: "SAFETY_ACK_REQUIRED"; readonly alerts: readonly PrescriptionSafetyAlert[] };

/** A group's rejection with its item indexes translated back to the request's. */
function inRequestIndexes(
  rejection: PrescriptionIssuanceRejection,
  itemIndexes: readonly number[],
): PrescriptionIssuanceRejection {
  const toRequest = (index: number): number => (index < 0 ? index : (itemIndexes[index] ?? index));
  switch (rejection.code) {
    case "CONTROLLED_PRESCRIPTION_FORM_REQUIRED":
      return {
        ...rejection,
        blockedItems: rejection.blockedItems.map((item) => ({ ...item, itemIndex: toRequest(item.itemIndex) })),
      };
    case "PRESCRIPTION_CATEGORY_MIXED":
      return {
        ...rejection,
        groups: rejection.groups.map((group) => ({ ...group, itemIndexes: group.itemIndexes.map(toRequest) })),
      };
    case "PRESCRIPTION_CATEGORY_MISMATCH":
    case "CONTROLLED_PRESCRIPTION_INCOMPLETE":
    case "CONTROLLED_TREATMENT_LIMIT_EXCEEDED":
      return rejection;
  }
}

export function decideGroupedPrescriptionIssuance(
  request: GroupedPrescriptionRequest,
  facts: PrescriptionIssuanceFacts,
): GroupedPrescriptionDecision {
  const grouping = groupPrescriptionItems(request.items, {
    body: request.body,
    markAsAntimicrobial: request.markAsAntimicrobial,
  });
  // Pending clinical validation: a medication needing a VISA talonário blocks the whole issuance.
  if (grouping.blocked.length > 0) {
    return { outcome: "REJECT", rejection: formRequiredRejection(grouping.blocked) };
  }

  const documents: GroupedPrescriptionDocument[] = [];
  for (const group of grouping.groups) {
    const legal = assessPrescriptionLegality(
      {
        items: group.itemIndexes.flatMap((index) => request.items[index] ?? []),
        body: group.carriesBody ? request.body : undefined,
        requestedCategory: group.category,
      },
      facts,
    );
    if (!legal.ok) {
      return { outcome: "REJECT", rejection: inRequestIndexes(legal.rejection, group.itemIndexes) };
    }
    documents.push({ ...group, category: legal.category, classifiedItems: legal.classifiedItems });
  }

  const safety = reviewPrescriptionSafety(
    { items: request.items, body: request.body, safetyOverride: request.safetyOverride },
    facts,
  );
  if (safety.outcome === "SAFETY_ACK_REQUIRED") {
    return safety;
  }
  return {
    outcome: "ISSUE",
    documents,
    safetyReview: safety.safetyReview,
    overriddenAlerts: safety.overriddenAlerts,
  };
}
