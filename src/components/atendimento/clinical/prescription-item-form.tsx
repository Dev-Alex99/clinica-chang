"use client";

import { useMemo } from "react";
import type { Dispatch, SetStateAction } from "react";
import { AutocompleteInput } from "@/components/shared/autocomplete-input";
import { searchMedications } from "@/lib/catalogs/br-clinical-catalogs";
import type { BrMedicationCatalogItem } from "@/lib/catalogs/br-clinical-catalogs";
import {
  isPrescriptionRoute,
  MAX_PRESCRIPTION_DAYS,
  PRESCRIPTION_FREQUENCY_SHORTCUTS,
  PRESCRIPTION_ROUTE_LABELS,
  PRESCRIPTION_ROUTES,
} from "@/lib/documents/prescription-posology";
import type { DraftPrescriptionItem, DurationKindValue } from "./prescription-draft";

interface PrescriptionItemFormProps {
  readonly draft: DraftPrescriptionItem;
  readonly onDraftChange: Dispatch<SetStateAction<DraftPrescriptionItem>>;
  readonly onSelectFromCatalog: (item: BrMedicationCatalogItem) => void;
  /** Adds the item, or replaces the one being edited. */
  readonly onSubmitItem: () => void;
  /** Set while an item of the list is loaded in the form. */
  readonly editing: boolean;
  readonly onCancelEdit: () => void;
  readonly onSaveFavorite: () => void;
  readonly savingFavorite: boolean;
}

const FIELD_CLASS_NAME =
  "w-full rounded-lg border border-neutral-200 bg-white px-2.5 py-1.5 text-xs text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-accent";

const SHORTCUT_CLASS_NAME =
  "rounded-full border px-2 py-0.5 text-[11px] font-semibold transition-colors aria-pressed:border-primary-600 aria-pressed:bg-primary-600 aria-pressed:text-white";

type TextField = "dosage" | "frequency" | "quantity" | "instructions";

function isDurationKind(value: string): value is DurationKindValue {
  return value === "" || value === "DAYS" || value === "CONTINUOUS" || value === "AS_NEEDED";
}

/**
 * The medication being written: catalog search, usage type, dose, route from the closed list,
 * frequency with shortcuts, duration (days, continuous use or as needed) and the favorite star.
 */
export function PrescriptionItemForm({
  draft,
  onDraftChange,
  onSelectFromCatalog,
  onSubmitItem,
  editing,
  onCancelEdit,
  onSaveFavorite,
  savingFavorite,
}: PrescriptionItemFormProps) {
  const medicationSuggestions = useMemo(
    () => searchMedications(draft.medication, 10),
    [draft.medication],
  );

  function textInput(field: TextField, label: string, placeholder: string) {
    return (
      <input
        type="text"
        aria-label={label}
        value={draft[field]}
        onChange={(event) => {
          const { value } = event.target;
          onDraftChange((prev) => ({ ...prev, [field]: value }));
        }}
        placeholder={placeholder}
        className={FIELD_CLASS_NAME}
      />
    );
  }

  return (
    <>
      <div className="grid grid-cols-2 gap-2">
        <div className="col-span-2 grid grid-cols-3 gap-2">
          <div className="col-span-2 flex items-center gap-1">
            <div className="min-w-0 flex-1">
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
                      <span className="truncate text-xs font-semibold text-neutral-900">
                        {item.name}
                      </span>
                      {item.isAntimicrobial && (
                        <span className="shrink-0 rounded-full border border-warning-300 bg-warning-50 px-1.5 py-0.5 text-[10px] font-semibold text-warning-800">
                          Antimicrobiano
                        </span>
                      )}
                      {item.controlled !== null && (
                        <span className="shrink-0 rounded-full border border-danger-300 bg-danger-50 px-1.5 py-0.5 text-[10px] font-semibold text-danger-800">
                          Controlado ({item.controlled.list})
                        </span>
                      )}
                    </div>
                    <span className="truncate text-[11px] text-neutral-900/65">
                      {item.category}
                    </span>
                  </div>
                )}
              />
            </div>
            <button
              type="button"
              aria-label="Salvar como favorito"
              title="Salvar como favorito"
              disabled={savingFavorite}
              onClick={onSaveFavorite}
              className="shrink-0 rounded-lg border border-neutral-200 bg-white px-2 py-1 text-sm leading-none text-warning-500 transition-colors hover:bg-warning-50 disabled:opacity-60"
            >
              ☆
            </button>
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
            className={FIELD_CLASS_NAME}
          >
            <option value="">Tipo de Uso</option>
            <option value="USO_INTERNO">Uso Interno</option>
            <option value="USO_EXTERNO">Uso Externo</option>
          </select>
        </div>

        {textInput("dosage", "Dose", "Dose (ex.: 500 mg)")}
        <select
          aria-label="Via de administração"
          value={draft.route}
          onChange={(event) => {
            const val = event.target.value;
            onDraftChange((prev) => ({ ...prev, route: isPrescriptionRoute(val) ? val : "" }));
          }}
          className={FIELD_CLASS_NAME}
        >
          <option value="">Via de administração</option>
          {PRESCRIPTION_ROUTES.map((route) => (
            <option key={route} value={route}>
              {PRESCRIPTION_ROUTE_LABELS[route]}
            </option>
          ))}
        </select>

        <div className="col-span-2 space-y-1">
          {textInput("frequency", "Frequência", "Frequência (ex.: 6/6h se dor)")}
          <div role="group" aria-label="Atalhos de frequência" className="flex flex-wrap gap-1">
            {PRESCRIPTION_FREQUENCY_SHORTCUTS.map((shortcut) => (
              <button
                key={shortcut}
                type="button"
                aria-pressed={draft.frequency === shortcut}
                onClick={() => {
                  onDraftChange((prev) => ({ ...prev, frequency: shortcut }));
                }}
                className={`${SHORTCUT_CLASS_NAME} border-neutral-200 bg-white text-primary-700 hover:bg-primary-50`}
              >
                {shortcut}
              </button>
            ))}
          </div>
        </div>

        <div className="flex gap-1">
          <select
            aria-label="Duração"
            value={draft.durationKind}
            onChange={(event) => {
              const val = event.target.value;
              onDraftChange((prev) => ({ ...prev, durationKind: isDurationKind(val) ? val : "" }));
            }}
            className={FIELD_CLASS_NAME}
          >
            <option value="">Duração</option>
            <option value="DAYS">Número de dias</option>
            <option value="CONTINUOUS">Uso contínuo</option>
            <option value="AS_NEEDED">Se necessário</option>
          </select>
          {draft.durationKind === "DAYS" && (
            <input
              type="number"
              inputMode="numeric"
              min={1}
              max={MAX_PRESCRIPTION_DAYS}
              aria-label="Dias de tratamento"
              placeholder="Dias"
              value={draft.durationDays}
              onChange={(event) => {
                const { value } = event.target;
                onDraftChange((prev) => ({ ...prev, durationDays: value }));
              }}
              className={`${FIELD_CLASS_NAME} w-20!`}
            />
          )}
        </div>
        {textInput("quantity", "Quantidade", "Quantidade (ex.: 1 caixa)")}
        <div className="col-span-2">
          {textInput(
            "instructions",
            "Orientações do medicamento",
            "Orientações (ex.: Se dor ou febre)",
          )}
        </div>
      </div>

      <div className="flex gap-2">
        <button
          type="button"
          onClick={onSubmitItem}
          className="flex-1 rounded-lg border border-primary-600 bg-white px-3 py-1.5 text-xs font-semibold text-primary-700 transition-colors hover:bg-primary-50"
        >
          {editing ? "Atualizar item" : "+ Adicionar Medicamento"}
        </button>
        {editing && (
          <button
            type="button"
            onClick={onCancelEdit}
            className="rounded-lg px-3 py-1.5 text-xs font-semibold text-neutral-600 hover:bg-neutral-100"
          >
            Cancelar edição
          </button>
        )}
      </div>
    </>
  );
}
