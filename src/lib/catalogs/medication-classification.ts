import { BR_MEDICATIONS_CATALOG } from "./br-clinical-catalogs";
import type { BrMedicationCatalogItem } from "./br-clinical-catalogs";
import {
  ADDITIONAL_CONTROLLED_SUBSTANCES,
  isPrintableControlledForm,
} from "./controlled-substances";
import type { ControlledClassification } from "./controlled-substances";
import { normalizeSearchText } from "./normalize-search-text";

/**
 * Classifies a prescribed medication against the Portaria 344 data. Shared by the
 * server's issuance policy (the source of truth) and the prescription form (warnings).
 */
export interface MedicationClassification {
  /** The catalog entry the text resolves to, by id (when the text still matches) or by exact name. */
  readonly catalogItem: BrMedicationCatalogItem | null;
  readonly controlled: ControlledClassification | null;
  /** True when neither the catalog nor a known controlled DCB recognises the text. */
  readonly isUnrecognized: boolean;
}

const CATALOG_BY_ID = new Map(BR_MEDICATIONS_CATALOG.map((item) => [item.id, item]));
const CATALOG_BY_NORMALIZED_NAME = new Map(
  BR_MEDICATIONS_CATALOG.map((item) => [normalizeSearchText(item.name), item]),
);

interface SubstanceMatcher {
  readonly pattern: RegExp;
  readonly classification: ControlledClassification;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const KNOWN_CONTROLLED_SUBSTANCES: readonly ControlledClassification[] = [
  ...BR_MEDICATIONS_CATALOG.flatMap((item) => (item.controlled === null ? [] : [item.controlled])),
  ...ADDITIONAL_CONTROLLED_SUBSTANCES,
];

/** Whole-word matchers on normalized text, so "escitalopram" never matches "citalopram". */
const SUBSTANCE_MATCHERS: readonly SubstanceMatcher[] = KNOWN_CONTROLLED_SUBSTANCES.map(
  (classification) => ({
    pattern: new RegExp(
      `(^|[^a-z0-9])${escapeRegExp(normalizeSearchText(classification.substanceDcb))}($|[^a-z0-9])`,
    ),
    classification,
  }),
);

/** Stricter first: a form the system cannot print outranks the printable RCE. */
function strictest(
  candidates: readonly (ControlledClassification | null)[],
): ControlledClassification | null {
  let chosen: ControlledClassification | null = null;
  for (const candidate of candidates) {
    if (candidate === null) {
      continue;
    }
    if (chosen === null || (isPrintableControlledForm(chosen.requiredForm) && !isPrintableControlledForm(candidate.requiredForm))) {
      chosen = candidate;
    }
  }
  return chosen;
}

/** Controlled substances named, as whole words, anywhere in `text`. */
export function findControlledSubstances(text: string): readonly ControlledClassification[] {
  const normalized = normalizeSearchText(text);
  return SUBSTANCE_MATCHERS.filter((matcher) => matcher.pattern.test(normalized)).map(
    (matcher) => matcher.classification,
  );
}

/**
 * A `catalogId` is honoured only while the text still equals that entry's name; otherwise
 * the text is matched by exact normalized name. Any controlled DCB in the text also counts,
 * and the strictest classification wins, so editing a catalog pick never loosens it.
 */
export function classifyPrescribedMedication(
  medication: string,
  catalogId?: string | undefined,
): MedicationClassification {
  const normalized = normalizeSearchText(medication);
  const byId = catalogId === undefined ? undefined : CATALOG_BY_ID.get(catalogId);
  const catalogItem =
    byId !== undefined && normalizeSearchText(byId.name) === normalized
      ? byId
      : (CATALOG_BY_NORMALIZED_NAME.get(normalized) ?? null);
  const substances = findControlledSubstances(medication);
  return {
    catalogItem,
    controlled: strictest([catalogItem?.controlled ?? null, ...substances]),
    isUnrecognized: catalogItem === null && substances.length === 0,
  };
}
