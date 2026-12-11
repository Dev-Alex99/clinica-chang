"use client";

import type { PrescriptionGroup } from "@/lib/documents/prescription-grouping";
import type { PrescriptionCategoryValue } from "./prescription-draft";

/** Spec 03, D9: what "Emitir" will print, one prescription per form, before it is issued. */

const CATEGORY_SHORT_LABELS: Readonly<Record<PrescriptionCategoryValue, string>> = {
  SIMPLE: "Simples",
  ANTIMICROBIAL: "Antimicrobiano",
  CONTROLLED_SPECIAL: "Controle Especial",
};

function itemCount(count: number): string {
  return `${count} ${count === 1 ? "item" : "itens"}`;
}

/** "Serão emitidas 2 receitas: Simples (2 itens) · Controle Especial (1 item)". */
export function prescriptionGroupingSummary(groups: readonly PrescriptionGroup[]): string {
  const parts = groups
    .map(
      (group) =>
        `${CATEGORY_SHORT_LABELS[group.category]} (${itemCount(group.itemIndexes.length)})`,
    )
    .join(" · ");
  return groups.length === 1
    ? `Será emitida 1 receita: ${parts}`
    : `Serão emitidas ${groups.length} receitas: ${parts}`;
}

interface PrescriptionGroupingSummaryProps {
  readonly groups: readonly PrescriptionGroup[];
  readonly continuousUse: boolean;
  readonly onContinuousUseChange: (continuousUse: boolean) => void;
  /** Offered while the other medications include one the catalog does not recognise. */
  readonly canMarkAsAntimicrobial: boolean;
  readonly markAsAntimicrobial: boolean;
  readonly onMarkAsAntimicrobialChange: (markAsAntimicrobial: boolean) => void;
}

const OPTION_CLASS =
  "flex items-center gap-2 rounded-lg border border-primary-300 bg-primary-50/70 px-2.5 py-1.5 text-[11px] font-semibold text-neutral-900";

export function PrescriptionGroupingSummary({
  groups,
  continuousUse,
  onContinuousUseChange,
  canMarkAsAntimicrobial,
  markAsAntimicrobial,
  onMarkAsAntimicrobialChange,
}: PrescriptionGroupingSummaryProps) {
  if (groups.every((group) => group.itemIndexes.length === 0)) {
    return null;
  }
  const categories = new Set(groups.map((group) => group.category));
  return (
    <div className="space-y-1.5">
      <p
        role="status"
        className="rounded-lg border border-neutral-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-neutral-900"
      >
        {prescriptionGroupingSummary(groups)}
      </p>
      {(canMarkAsAntimicrobial || markAsAntimicrobial) && (
        <label className={OPTION_CLASS}>
          <input
            type="checkbox"
            checked={markAsAntimicrobial}
            onChange={(event) => {
              onMarkAsAntimicrobialChange(event.target.checked);
            }}
            className="h-3.5 w-3.5 accent-primary-600"
          />
          <span>Contém antimicrobiano fora do catálogo (2 vias — RDC 471)</span>
        </label>
      )}
      {categories.has("ANTIMICROBIAL") && (
        <label className={OPTION_CLASS}>
          <input
            type="checkbox"
            checked={continuousUse}
            onChange={(event) => {
              onContinuousUseChange(event.target.checked);
            }}
            className="h-3.5 w-3.5 accent-primary-600"
          />
          <span>Uso Contínuo (validade 90 dias — RDC ANVISA nº 471/2021)</span>
        </label>
      )}
      {categories.has("CONTROLLED_SPECIAL") && (
        <p className="rounded-lg border border-warning-200 bg-warning-50 px-2.5 py-1.5 text-[11px] font-medium text-warning-900">
          Receita de Controle Especial (2 vias — Portaria 344): somente medicamentos das listas C1 e
          C5, com quantidade e duração de até 60 dias. Exige o endereço completo do paciente e o
          telefone da clínica.
        </p>
      )}
    </div>
  );
}
