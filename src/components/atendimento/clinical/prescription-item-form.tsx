"use client";

import { useMemo } from "react";
import type { Dispatch, SetStateAction } from "react";
import { AutocompleteInput } from "@/components/shared/autocomplete-input";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { PlusIcon, StarIcon } from "@/components/ui/icons";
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

const SHORTCUT_CLASS_NAME =
  "rounded-full border border-neutral-300 bg-white px-2.5 py-0.5 text-xs font-medium text-neutral-800 " +
  "transition-colors hover:bg-neutral-100 pointer-coarse:min-h-11 " +
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-600 " +
  "aria-pressed:border-primary-600 aria-pressed:bg-primary-600 aria-pressed:text-white";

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

  function textField(field: TextField, label: string, placeholder: string) {
    return (
      <Field label={label}>
        {(control) => (
          <input
            {...control}
            type="text"
            value={draft[field]}
            onChange={(event) => {
              const { value } = event.target;
              onDraftChange((prev) => ({ ...prev, [field]: value }));
            }}
            placeholder={placeholder}
          />
        )}
      </Field>
    );
  }

  return (
    <div className="@container space-y-3">
      <div className="flex items-end gap-2">
        <div className="min-w-0 flex-1">
          <Field label="Medicamento">
            {(control) => (
              <AutocompleteInput<BrMedicationCatalogItem>
                id={control.id}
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
                placeholder="Dipirona, amoxicilina…"
                ariaLabel="Buscar medicamento no catálogo"
                renderOption={(item) => (
                  <div className="flex flex-col gap-0.5">
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="truncate text-sm font-medium text-neutral-900">
                        {item.name}
                      </span>
                      {item.isAntimicrobial && (
                        <span className="shrink-0 rounded-full border border-warning-border bg-warning-bg px-2 py-0.5 text-xs text-warning-text">
                          Antimicrobiano
                        </span>
                      )}
                      {item.controlled !== null && (
                        <span className="shrink-0 rounded-full border border-danger-border bg-danger-bg px-2 py-0.5 text-xs text-danger-text">
                          Controlado ({item.controlled.list})
                        </span>
                      )}
                    </div>
                    <span className="truncate text-xs text-neutral-600">{item.category}</span>
                  </div>
                )}
              />
            )}
          </Field>
        </div>
        <Button
          variant="secondary"
          icon={<StarIcon />}
          title="Salvar como favorito"
          loading={savingFavorite}
          onClick={onSaveFavorite}
        >
          <span className="sr-only">Salvar como favorito</span>
        </Button>
      </div>

      <div className="grid gap-3 @sm:grid-cols-2">
        <Field label="Tipo de uso">
          {(control) => (
            <select
              {...control}
              value={draft.usageType}
              onChange={(event) => {
                const val = event.target.value;
                onDraftChange((prev) => ({
                  ...prev,
                  usageType: val === "USO_INTERNO" || val === "USO_EXTERNO" ? val : "",
                }));
              }}
            >
              <option value="">Não informado</option>
              <option value="USO_INTERNO">Uso interno</option>
              <option value="USO_EXTERNO">Uso externo</option>
            </select>
          )}
        </Field>
        <Field label="Via de administração">
          {(control) => (
            <select
              {...control}
              value={draft.route}
              onChange={(event) => {
                const val = event.target.value;
                onDraftChange((prev) => ({ ...prev, route: isPrescriptionRoute(val) ? val : "" }));
              }}
            >
              <option value="">Não informada</option>
              {PRESCRIPTION_ROUTES.map((route) => (
                <option key={route} value={route}>
                  {PRESCRIPTION_ROUTE_LABELS[route]}
                </option>
              ))}
            </select>
          )}
        </Field>
        {textField("dosage", "Dose", "500 mg")}
        {textField("quantity", "Quantidade", "1 caixa")}
      </div>

      <div className="space-y-2">
        {textField("frequency", "Frequência", "6/6h se dor")}
        <div role="group" aria-label="Atalhos de frequência" className="flex flex-wrap gap-1.5">
          {PRESCRIPTION_FREQUENCY_SHORTCUTS.map((shortcut) => (
            <button
              key={shortcut}
              type="button"
              aria-pressed={draft.frequency === shortcut}
              onClick={() => {
                onDraftChange((prev) => ({ ...prev, frequency: shortcut }));
              }}
              className={SHORTCUT_CLASS_NAME}
            >
              {shortcut}
            </button>
          ))}
        </div>
      </div>

      <div className="grid gap-3 @sm:grid-cols-2">
        <Field label="Duração">
          {(control) => (
            <select
              {...control}
              value={draft.durationKind}
              onChange={(event) => {
                const val = event.target.value;
                onDraftChange((prev) => ({
                  ...prev,
                  durationKind: isDurationKind(val) ? val : "",
                }));
              }}
            >
              <option value="">Não informada</option>
              <option value="DAYS">Número de dias</option>
              <option value="CONTINUOUS">Uso contínuo</option>
              <option value="AS_NEEDED">Se necessário</option>
            </select>
          )}
        </Field>
        {draft.durationKind === "DAYS" && (
          <Field label="Dias de tratamento">
            {(control) => (
              <input
                {...control}
                className={`${control.className} tabular-nums`}
                type="number"
                inputMode="numeric"
                min={1}
                max={MAX_PRESCRIPTION_DAYS}
                value={draft.durationDays}
                onChange={(event) => {
                  const { value } = event.target;
                  onDraftChange((prev) => ({ ...prev, durationDays: value }));
                }}
              />
            )}
          </Field>
        )}
      </div>
      {textField("instructions", "Orientações do medicamento", "Se dor ou febre")}

      <div className="flex flex-wrap gap-2">
        <Button
          variant="secondary"
          icon={editing ? undefined : <PlusIcon />}
          onClick={onSubmitItem}
        >
          {editing ? "Atualizar item" : "Adicionar medicamento"}
        </Button>
        {editing && (
          <Button variant="ghost" onClick={onCancelEdit}>
            Cancelar edição
          </Button>
        )}
      </div>
    </div>
  );
}
