"use client";

import { useMemo } from "react";
import type { Dispatch, SetStateAction } from "react";
import { AutocompleteInput } from "@/components/shared/autocomplete-input";
import { searchMedications } from "@/lib/catalogs/br-clinical-catalogs";
import type { BrMedicationCatalogItem } from "@/lib/catalogs/br-clinical-catalogs";
import type { DraftPrescriptionItem } from "./prescription-draft";

interface PrescriptionItemFormProps {
  readonly draft: DraftPrescriptionItem;
  readonly onDraftChange: Dispatch<SetStateAction<DraftPrescriptionItem>>;
  readonly onSelectFromCatalog: (item: BrMedicationCatalogItem) => void;
  readonly onAdd: () => void;
}

const FIELD_CLASS_NAME =
  "w-full rounded-lg border border-[#C3E7EC] bg-white px-2.5 py-1.5 text-xs text-[#263547]";

type FreeTextField = "dosage" | "route" | "frequency" | "duration" | "quantity" | "instructions";

const FREE_TEXT_FIELDS: readonly { readonly field: FreeTextField; readonly placeholder: string }[] = [
  { field: "dosage", placeholder: "Dose (ex.: 500 mg)" },
  { field: "route", placeholder: "Via (ex.: Oral)" },
  { field: "frequency", placeholder: "Frequência (ex.: 6/6h)" },
  { field: "duration", placeholder: "Duração (ex.: 5 dias)" },
  { field: "quantity", placeholder: "Quantidade (ex.: 1 caixa)" },
  { field: "instructions", placeholder: "Orientações (ex.: Se dor ou febre)" },
];

/** The medication being written: catalog search, usage type, posology and the add button. */
export function PrescriptionItemForm({
  draft,
  onDraftChange,
  onSelectFromCatalog,
  onAdd,
}: PrescriptionItemFormProps) {
  const medicationSuggestions = useMemo(
    () => searchMedications(draft.medication, 10),
    [draft.medication],
  );

  return (
    <>
      <div className="grid grid-cols-2 gap-2">
        <div className="col-span-2 grid grid-cols-3 gap-2">
          <div className="col-span-2">
            <AutocompleteInput<BrMedicationCatalogItem>
              value={draft.medication}
              onChange={(nextValue) => {
                onDraftChange((prev) => ({
                  ...prev,
                  medication: nextValue,
                  catalogId: nextValue === prev.medication ? prev.catalogId : undefined,
                }));
              }}
              items={medicationSuggestions}
              onSelect={onSelectFromCatalog}
              getSearchText={(item) => item.category}
              placeholder="Medicamento * (ex.: Dipirona, Amoxicilina...)"
              ariaLabel="Buscar medicamento no catálogo"
              className="px-2.5! py-1.5! pr-8! text-xs!"
              renderOption={(item) => (
                <div className="flex flex-col gap-0.5">
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="truncate text-xs font-semibold text-[#263547]">
                      {item.name}
                    </span>
                    {item.isAntimicrobial && (
                      <span className="shrink-0 rounded-full border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                        Antimicrobiano
                      </span>
                    )}
                    {item.controlled !== null && (
                      <span className="shrink-0 rounded-full border border-red-300 bg-red-50 px-1.5 py-0.5 text-[10px] font-semibold text-red-800">
                        Controlado ({item.controlled.list})
                      </span>
                    )}
                  </div>
                  <span className="truncate text-[11px] text-[#263547]/65">{item.category}</span>
                </div>
              )}
            />
          </div>
          <select
            aria-label="Tipo de uso do medicamento"
            value={draft.usageType}
            onChange={(event) => {
              const val = event.target.value;
              onDraftChange((prev) => ({
                ...prev,
                usageType: val === "USO_INTERNO" || val === "USO_EXTERNO" ? val : "",
              }));
            }}
            className="w-full rounded-lg border border-[#C3E7EC] bg-white px-2 py-1.5 text-xs text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]"
          >
            <option value="">Tipo de Uso</option>
            <option value="USO_INTERNO">Uso Interno</option>
            <option value="USO_EXTERNO">Uso Externo</option>
          </select>
        </div>
        {FREE_TEXT_FIELDS.map(({ field, placeholder }) => (
          <input
            key={field}
            type="text"
            value={draft[field]}
            onChange={(event) => {
              const { value } = event.target;
              onDraftChange((prev) => ({ ...prev, [field]: value }));
            }}
            placeholder={placeholder}
            className={FIELD_CLASS_NAME}
          />
        ))}
      </div>

      <button
        type="button"
        onClick={onAdd}
        className="w-full rounded-lg border border-[#1E7A84] bg-white px-3 py-1.5 text-xs font-semibold text-[#1E7A84] transition-colors hover:bg-[#E6F6F8]"
      >
        + Adicionar Medicamento
      </button>
    </>
  );
}
