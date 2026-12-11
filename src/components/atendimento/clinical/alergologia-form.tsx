"use client";

import { useState } from "react";
import type {
  AlergologiaPayload,
  AlergologiaV1Payload,
  SpecialtyPayload,
} from "@/lib/clinical/clinical-schemas";
import { PediatricDoseCalculator } from "./clinical-calculators";
import { LegacyAllergyPlanFields } from "./legacy-allergy-plan-fields";
import { PrickTestSection } from "./prick-test-section";
import { isVersionedPayload } from "@/lib/clinical/versioned-payload";

interface AlergologiaFormProps {
  readonly payload: AlergologiaPayload;
  readonly disabled: boolean;
  readonly onChange: (next: SpecialtyPayload) => void;
}

/** The fields every Alergologia version has: flat in v1, under `values` from v2. */
type AllergyCommonFields = Pick<AlergologiaV1Payload, "triggers">;

/**
 * The Alergologia specialty form: triggers and prick test. A v1 prontuário keeps its simple prick
 * grid, immunotherapy protocol and anaphylaxis plan; v2 has prick test 2.0 and records
 * immunotherapy in courses and the anaphylaxis plan as a document (spec 04, D7).
 */
export function AlergologiaForm({ payload, disabled, onChange }: AlergologiaFormProps) {
  const fields: AllergyCommonFields = !isVersionedPayload(payload) ? payload : payload.values;

  function update(patch: Partial<AllergyCommonFields>): void {
    onChange(
      !isVersionedPayload(payload)
        ? { ...payload, ...patch }
        : { ...payload, values: { ...payload.values, ...patch } },
    );
  }

  const [triggerInput, setTriggerInput] = useState("");
  const [allergenInput, setAllergenInput] = useState("");
  const [whealInput, setWhealInput] = useState("0");
  const [positiveInput, setPositiveInput] = useState(false);

  function handleAddTrigger(): void {
    const trimmed = triggerInput.trim();
    if (trimmed.length === 0 || fields.triggers.includes(trimmed)) {
      return;
    }
    update({
      triggers: [...fields.triggers, trimmed],
    });
    setTriggerInput("");
  }

  function handleRemoveTrigger(target: string): void {
    update({
      triggers: fields.triggers.filter((item) => item !== target),
    });
  }

  function handleAddPrickRow(): void {
    if (isVersionedPayload(payload)) return;
    const trimmed = allergenInput.trim();
    if (trimmed.length === 0) {
      return;
    }
    const whealMm = Number.parseFloat(whealInput.replace(",", "."));
    const safeWheal = Number.isFinite(whealMm) && whealMm >= 0 ? whealMm : 0;

    onChange({
      ...payload,
      prickTestResults: [
        ...payload.prickTestResults,
        {
          allergen: trimmed,
          whealMm: safeWheal,
          positive: positiveInput,
        },
      ],
    });
    setAllergenInput("");
    setWhealInput("0");
    setPositiveInput(false);
  }

  function handleRemovePrickRow(index: number): void {
    if (isVersionedPayload(payload)) return;
    onChange({
      ...payload,
      prickTestResults: payload.prickTestResults.filter((_, idx) => idx !== index),
    });
  }

  return (
    <div className="space-y-5">
      {/* Triggers */}
      <div>
        <h4 className="mb-2 text-xs font-bold uppercase tracking-wide text-primary-700">
          Gatilhos Identificados
        </h4>
        {fields.triggers.length > 0 && (
          <div className="mb-2 flex flex-wrap gap-1.5">
            {fields.triggers.map((trigger) => (
              <span
                key={trigger}
                className="inline-flex items-center gap-1.5 rounded-full border border-primary-300 bg-primary-50 px-3 py-1 text-xs font-semibold text-neutral-900"
              >
                <span>{trigger}</span>
                {!disabled && (
                  <button
                    type="button"
                    aria-label={`Remover gatilho ${trigger}`}
                    onClick={() => {
                      handleRemoveTrigger(trigger);
                    }}
                    className="text-primary-700 hover:text-neutral-900"
                  >
                    ×
                  </button>
                )}
              </span>
            ))}
          </div>
        )}
        {!disabled && (
          <div className="flex gap-2">
            <input
              type="text"
              value={triggerInput}
              onChange={(event) => {
                setTriggerInput(event.target.value);
              }}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                if (event.key === "Enter") {
                  event.preventDefault();
                  handleAddTrigger();
                }
              }}
              placeholder="Ex.: Ácaros, poeira domiciliar, AINEs, mudança climática"
              className="flex-1 rounded-lg border border-neutral-200 px-3 py-2 text-sm text-neutral-900"
            />
            <button
              type="button"
              onClick={handleAddTrigger}
              className="rounded-lg bg-primary-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-primary-700"
            >
              Adicionar
            </button>
          </div>
        )}
      </div>

      {/* Prick Test */}
      {!isVersionedPayload(payload) ? (
        <div>
          <h4 className="mb-2 text-xs font-bold uppercase tracking-wide text-primary-700">
            Prick Test (Teste Cutâneo de Puntura)
          </h4>

          {payload.prickTestResults.length > 0 ? (
            <div className="mb-3 overflow-x-auto rounded-xl border border-neutral-200">
              <table className="min-w-full divide-y divide-neutral-100 text-left text-xs">
                <thead className="bg-neutral-50 text-neutral-900">
                  <tr>
                    <th className="px-3 py-2 font-semibold">Alérgeno</th>
                    <th className="px-3 py-2 font-semibold">Pápula (mm)</th>
                    <th className="px-3 py-2 font-semibold">Resultado</th>
                    {!disabled && <th className="px-3 py-2 text-right font-semibold">Ação</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100 bg-white">
                  {payload.prickTestResults.map((row, index) => (
                    <tr key={`${row.allergen}-${index}`}>
                      <td className="px-3 py-2 font-medium text-neutral-900">{row.allergen}</td>
                      <td className="px-3 py-2 text-neutral-900">{row.whealMm} mm</td>
                      <td className="px-3 py-2">
                        <span
                          className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                            row.positive
                              ? "bg-danger-100 text-danger-800"
                              : "bg-success-100 text-success-800"
                          }`}
                        >
                          {row.positive ? "Positivo" : "Negativo"}
                        </span>
                      </td>
                      {!disabled && (
                        <td className="px-3 py-2 text-right">
                          <button
                            type="button"
                            onClick={() => {
                              handleRemovePrickRow(index);
                            }}
                            className="text-xs font-semibold text-danger-700 hover:underline"
                          >
                            Remover
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="mb-2 text-xs text-neutral-500">
              Nenhum resultado de Prick Test registrado.
            </p>
          )}

          {!disabled && (
            <div className="grid gap-2 rounded-xl border border-neutral-100 bg-neutral-50 p-3 sm:grid-cols-12">
              <input
                type="text"
                value={allergenInput}
                onChange={(event) => {
                  setAllergenInput(event.target.value);
                }}
                placeholder="Alérgeno (ex.: Dermatophagoides pteronyssinus)"
                className="rounded-lg border border-neutral-200 bg-white px-3 py-2 text-xs text-neutral-900 sm:col-span-5"
              />
              <input
                type="number"
                min={0}
                max={100}
                step="0.5"
                value={whealInput}
                onChange={(event) => {
                  setWhealInput(event.target.value);
                }}
                placeholder="Pápula (mm)"
                className="rounded-lg border border-neutral-200 bg-white px-3 py-2 text-xs text-neutral-900 sm:col-span-2"
              />
              <label className="flex items-center gap-2 rounded-lg border border-neutral-200 bg-white px-3 py-2 text-xs font-semibold text-neutral-900 sm:col-span-3">
                <input
                  type="checkbox"
                  checked={positiveInput}
                  onChange={(event) => {
                    setPositiveInput(event.target.checked);
                  }}
                  className="h-4 w-4 accent-primary-600"
                />
                <span>Positivo</span>
              </label>
              <button
                type="button"
                onClick={handleAddPrickRow}
                className="rounded-lg bg-primary-600 px-3 py-2 text-xs font-semibold text-white hover:bg-primary-700 sm:col-span-2"
              >
                + Linha
              </button>
            </div>
          )}
        </div>
      ) : (
        <div>
          <h4 className="mb-2 text-xs font-bold uppercase tracking-wide text-primary-700">
            Prick Test (Teste Cutâneo de Puntura)
          </h4>
          <PrickTestSection
            prickTest={payload.values.prickTest}
            disabled={disabled}
            onChange={(prickTest) => {
              onChange({ ...payload, values: { ...payload.values, prickTest } });
            }}
          />
        </div>
      )}

      {!isVersionedPayload(payload) && (
        <LegacyAllergyPlanFields
          fields={payload}
          disabled={disabled}
          onChange={(patch) => {
            onChange({ ...payload, ...patch });
          }}
        />
      )}

      <PediatricDoseCalculator />
    </div>
  );
}
