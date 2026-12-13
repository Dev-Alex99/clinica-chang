"use client";

import { useId, useMemo } from "react";
import { AutocompleteInput } from "@/components/shared/autocomplete-input";
import { ALLERGY_CATEGORIES, ALLERGY_SEVERITIES, ALLERGY_VERIFICATIONS } from "@/db/schema/enums";
import type { AllergyCategory, AllergySeverity, AllergyVerification } from "@/db/schema/enums";
import { normalizeSearchText, searchAllergens } from "@/lib/catalogs/br-clinical-catalogs";
import {
  ALLERGY_CATEGORY_LABELS,
  ALLERGY_VERIFICATION_LABELS,
} from "@/lib/clinical/allergy-labels";
import type { BrAllergenCatalogItem } from "@/lib/catalogs/br-clinical-catalogs";
import { RequiredMark } from "@/components/ui/field";

export const CATEGORY_LABELS: Readonly<Record<AllergyCategory, string>> = ALLERGY_CATEGORY_LABELS;

export const SEVERITY_LABELS: Readonly<Record<AllergySeverity, string>> = {
  MILD: "Leve",
  MODERATE: "Moderada",
  SEVERE: "Grave",
  LIFE_THREATENING: "Risco de Vida",
};

export const SUBSTANCE_REQUIRED_MESSAGE = "Informe a substância alérgica.";

/** One allergy being typed in, before it is sent as `createAllergySchema`. */
export interface AllergyDraft {
  readonly category: AllergyCategory;
  readonly substance: string;
  readonly severity: AllergySeverity;
  readonly reaction: string;
  readonly verification: AllergyVerification;
}

export function emptyAllergyDraft(substance = ""): AllergyDraft {
  return {
    category: "MEDICATION",
    substance,
    severity: "MODERATE",
    reaction: "",
    verification: "CONFIRMED",
  };
}

/** The request body for one new active allergy (`createAllergySchema`). */
export function allergyRequestFromDraft(draft: AllergyDraft) {
  const reaction = draft.reaction.trim();
  return {
    category: draft.category,
    substance: draft.substance.trim(),
    severity: draft.severity,
    reaction: reaction.length > 0 ? reaction : null,
    status: "ACTIVE" as const,
    verification: draft.verification,
  };
}

function mapCatalogAllergenCategory(item: BrAllergenCatalogItem): AllergyCategory {
  const normalizedName = normalizeSearchText(item.name);
  if (normalizedName.includes("latex")) {
    return "LATEX";
  }
  if (normalizedName.includes("contraste")) {
    return "CONTRAST";
  }
  switch (item.category) {
    case "Medicamento":
      return "MEDICATION";
    case "Alimento":
      return "FOOD";
    case "Ambiental":
      return "ENVIRONMENTAL";
    case "Inseto":
      return "INSECT";
    case "Contato":
      return "OTHER";
  }
}

const SELECT_CLASS =
  "w-full rounded-lg border border-neutral-300 bg-white px-2 py-1 text-xs text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-accent";
const LABEL_CLASS = "mb-0.5 block text-xs font-semibold text-neutral-900";

interface AllergyFieldsProps {
  readonly draft: AllergyDraft;
  readonly onChange: (next: AllergyDraft) => void;
  /** Focus the substance field on mount (a row the doctor just added). */
  readonly autoFocus?: boolean;
}

/**
 * Substance (with the allergen catalog), category, severity, reaction and verification
 * (confirmada/suspeita) of one allergy. Renders grid cells for a 12-column form grid.
 */
export function AllergyFields({ draft, onChange, autoFocus = false }: AllergyFieldsProps) {
  const fieldId = useId();
  const allergenSuggestions = useMemo(
    () => searchAllergens(draft.substance, 12),
    [draft.substance],
  );

  return (
    <>
      <div className="lg:col-span-3">
        <label htmlFor={`${fieldId}-substance`} className={LABEL_CLASS}>
          Substância
          <RequiredMark />
        </label>
        <AutocompleteInput<BrAllergenCatalogItem>
          id={`${fieldId}-substance`}
          required
          autoFocus={autoFocus}
          value={draft.substance}
          onChange={(substance) => {
            onChange({ ...draft, substance });
          }}
          items={allergenSuggestions}
          onSelect={(item) => {
            const useDefaultReaction =
              draft.reaction.trim().length === 0 &&
              item.defaultReaction !== undefined &&
              item.defaultReaction.trim().length > 0;
            onChange({
              ...draft,
              substance: item.name,
              category: mapCatalogAllergenCategory(item),
              reaction:
                useDefaultReaction && item.defaultReaction !== undefined
                  ? item.defaultReaction
                  : draft.reaction,
            });
          }}
          getSearchText={(item) => `${item.category} ${item.defaultReaction ?? ""}`}
          placeholder="Ex.: Dipirona, Penicilina, Látex"
          ariaLabel="Substância alérgica"
          emptyMessage="Substância fora do catálogo — pressione Salvar para manter o texto."
          className="!rounded-lg !border-neutral-300 !px-2.5 !py-1 !pr-8 !text-xs !text-neutral-900"
          renderOption={(item) => (
            <div className="flex flex-col gap-0.5">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-xs font-semibold text-neutral-900">{item.name}</span>
                <span className="shrink-0 rounded-md bg-primary-50 px-1.5 py-0.5 text-xs font-semibold text-primary-700">
                  {item.category}
                </span>
              </div>
              {item.defaultReaction !== undefined && (
                <span className="truncate text-xs text-neutral-900/65">
                  Reação típica: {item.defaultReaction}
                </span>
              )}
            </div>
          )}
        />
      </div>

      <div className="lg:col-span-2">
        <label htmlFor={`${fieldId}-category`} className={LABEL_CLASS}>
          Categoria
        </label>
        <select
          id={`${fieldId}-category`}
          value={draft.category}
          onChange={(event) => {
            const category = ALLERGY_CATEGORIES.find((item) => item === event.target.value);
            if (category !== undefined) onChange({ ...draft, category });
          }}
          className={SELECT_CLASS}
        >
          {ALLERGY_CATEGORIES.map((item) => (
            <option key={item} value={item}>
              {CATEGORY_LABELS[item]}
            </option>
          ))}
        </select>
      </div>

      <div className="lg:col-span-2">
        <label htmlFor={`${fieldId}-severity`} className={LABEL_CLASS}>
          Gravidade
        </label>
        <select
          id={`${fieldId}-severity`}
          value={draft.severity}
          onChange={(event) => {
            const severity = ALLERGY_SEVERITIES.find((item) => item === event.target.value);
            if (severity !== undefined) onChange({ ...draft, severity });
          }}
          className={SELECT_CLASS}
        >
          {ALLERGY_SEVERITIES.map((item) => (
            <option key={item} value={item}>
              {SEVERITY_LABELS[item]}
            </option>
          ))}
        </select>
      </div>

      <div className="lg:col-span-3">
        <label htmlFor={`${fieldId}-reaction`} className={LABEL_CLASS}>
          Reação Observada
        </label>
        <input
          id={`${fieldId}-reaction`}
          type="text"
          value={draft.reaction}
          onChange={(event) => {
            onChange({ ...draft, reaction: event.target.value });
          }}
          placeholder="Ex.: Urticária, angioedema"
          className="w-full rounded-lg border border-neutral-300 px-2.5 py-1 text-xs text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-accent"
        />
      </div>

      <fieldset className="lg:col-span-2">
        <legend className={LABEL_CLASS}>Verificação</legend>
        <div className="flex flex-wrap gap-x-3 gap-y-1 py-1">
          {ALLERGY_VERIFICATIONS.map((item) => (
            <label key={item} className="inline-flex items-center gap-1 text-xs text-neutral-900">
              <input
                type="radio"
                name={`${fieldId}-verification`}
                value={item}
                checked={draft.verification === item}
                onChange={() => {
                  onChange({ ...draft, verification: item });
                }}
                className="h-3.5 w-3.5 accent-primary-600"
              />
              {ALLERGY_VERIFICATION_LABELS[item]}
            </label>
          ))}
        </div>
      </fieldset>
    </>
  );
}
