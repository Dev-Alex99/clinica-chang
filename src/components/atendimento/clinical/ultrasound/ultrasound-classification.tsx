"use client";

import { useId } from "react";
import { categoryOf } from "@/lib/clinical/ultrasound/classification";
import type {
  CategoryProposal,
  ClassificationAnswers,
  ClassificationDefinition,
} from "@/lib/clinical/ultrasound/classification";
import type { UltrasoundClassificationValue } from "@/lib/clinical/ultrasound/report-payload";
import { USG_INPUT_CLASS } from "./ultrasound-fields";

interface ClassificationFieldProps {
  readonly classification: ClassificationDefinition;
  /** "Lesão 2", for a classification per item. */
  readonly itemLabel: string | null;
  readonly entry: UltrasoundClassificationValue | undefined;
  /** What the engine proposes (`classificationProposal`), `null` when the doctor alone chooses. */
  readonly proposal: CategoryProposal | null;
  readonly disabled: boolean;
  readonly onAnswers: (answers: ClassificationAnswers) => void;
  readonly onCategory: (category: string | null) => void;
}

function proposalText(proposal: CategoryProposal): string {
  switch (proposal.status) {
    case "OK":
      return proposal.points === null
        ? `Proposta pelos critérios: ${proposal.category.labelPt}`
        : `Proposta: ${proposal.category.labelPt} (${String(proposal.points)} pontos)`;
    case "INCOMPLETE":
      return "Proposta: responda a todos os descritores.";
    case "NO_RULE_MET":
      return "Proposta: informe as medidas e achados usados pelos critérios.";
  }
}

/**
 * A classification of the definition: the descriptors of a `points` one with the proposed category,
 * and the category the doctor keeps, which may differ from the proposal.
 */
export function ClassificationField({
  classification,
  itemLabel,
  entry,
  proposal,
  disabled,
  onAnswers,
  onCategory,
}: ClassificationFieldProps) {
  const selectId = useId();
  const answers = entry?.answers ?? {};
  const chosen = entry?.category ?? null;
  const chosenCategory = chosen === null ? undefined : categoryOf(classification, chosen);
  const title =
    itemLabel === null ? classification.labelPt : `${classification.labelPt} — ${itemLabel}`;

  function toggle(descriptorId: string, code: string, multiple: boolean, checked: boolean): void {
    const current = answers[descriptorId] ?? [];
    const next = multiple
      ? checked
        ? [...current, code]
        : current.filter((value) => value !== code)
      : [code];
    onAnswers({ ...answers, [descriptorId]: next });
  }

  return (
    <fieldset className="space-y-2 rounded-xl border border-neutral-200 bg-white p-3">
      <legend className="px-1 text-xs font-bold text-neutral-900">{title}</legend>
      {classification.kind === "points" &&
        classification.descriptors.map((descriptor) => (
          <fieldset key={descriptor.id} className="space-y-1">
            <legend className="text-xs font-semibold text-neutral-900">{descriptor.labelPt}</legend>
            {/* Each option a 24 px row, 8 px apart: the WCAG 2.2 target size axe checks. */}
            <div className="flex flex-wrap gap-x-4 gap-y-2">
              {descriptor.options.map((option) => (
                <label
                  key={option.code}
                  className="inline-flex min-h-6 items-center gap-1.5 text-xs text-neutral-900"
                >
                  <input
                    type={descriptor.multiple ? "checkbox" : "radio"}
                    name={`${selectId}-${descriptor.id}`}
                    disabled={disabled}
                    checked={(answers[descriptor.id] ?? []).includes(option.code)}
                    onChange={(event) => {
                      toggle(descriptor.id, option.code, descriptor.multiple, event.target.checked);
                    }}
                    className="size-4 accent-primary-600"
                  />
                  {`${option.labelPt} (${String(option.points)})`}
                </label>
              ))}
            </div>
          </fieldset>
        ))}
      {proposal !== null && (
        <p role="status" className="text-xs text-neutral-900">
          {proposalText(proposal)}
        </p>
      )}
      <div className="flex flex-col gap-1 sm:max-w-sm">
        <label htmlFor={selectId} className="text-xs font-semibold text-neutral-900">
          {`Categoria — ${title}`}
        </label>
        <select
          id={selectId}
          disabled={disabled}
          value={chosen ?? ""}
          onChange={(event) => {
            onCategory(event.target.value === "" ? null : event.target.value);
          }}
          className={USG_INPUT_CLASS}
        >
          <option value="">Sem categoria</option>
          {classification.categories.map((category) => (
            <option key={category.code} value={category.code}>
              {category.labelPt}
            </option>
          ))}
        </select>
      </div>
      {chosenCategory !== undefined && (
        <p className="text-xs text-neutral-900/80">
          {chosenCategory.descriptionPt}
          {chosenCategory.recommendationPt === null
            ? ""
            : ` Recomendação: ${chosenCategory.recommendationPt}`}
        </p>
      )}
    </fieldset>
  );
}
