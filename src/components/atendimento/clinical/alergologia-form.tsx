"use client";

import { useState } from "react";
import type { AlergologiaPayload, AlergologiaV1Payload, SpecialtyPayload } from "@/lib/clinical/clinical-schemas";
import { PediatricDoseCalculator } from "./clinical-calculators";
import { PrickTestSection } from "./prick-test-section";
import { parseOptionalInt } from "./vital-signs-section";

interface AlergologiaFormProps {
  readonly payload: AlergologiaPayload;
  readonly disabled: boolean;
  readonly onChange: (next: SpecialtyPayload) => void;
}

/** The fields every Alergologia version has: flat in v1, under `values` from v2. */
type AllergyCommonFields = Pick<AlergologiaV1Payload, "triggers" | "immunotherapyProtocol" | "anaphylaxisActionPlan">;

/**
 * The Alergologia specialty form: triggers, prick test, immunotherapy and anaphylaxis plan. A v1
 * prontuário keeps its simple prick grid; v2 has prick test 2.0 (spec 04, D7).
 */
export function AlergologiaForm({ payload, disabled, onChange }: AlergologiaFormProps) {
  const fields: AllergyCommonFields = payload.schemaVersion === 1 ? payload : payload.values;

  function update(patch: Partial<AllergyCommonFields>): void {
    onChange(
      payload.schemaVersion === 1
        ? { ...payload, ...patch }
        : { ...payload, values: { ...payload.values, ...patch } },
    );
  }

  const [triggerInput, setTriggerInput] = useState("");
  const [allergenInput, setAllergenInput] = useState("");
  const [whealInput, setWhealInput] = useState("0");
  const [positiveInput, setPositiveInput] = useState(false);

  const hasImmunotherapy = fields.immunotherapyProtocol !== null && fields.immunotherapyProtocol !== undefined;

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
    if (payload.schemaVersion !== 1) return;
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
    if (payload.schemaVersion !== 1) return;
    onChange({
      ...payload,
      prickTestResults: payload.prickTestResults.filter((_, idx) => idx !== index),
    });
  }

  function handleToggleImmunotherapy(enabled: boolean): void {
    if (!enabled) {
      update({
        immunotherapyProtocol: null,
      });
      return;
    }
    update({
      immunotherapyProtocol: {
        vaccineName: "",
        dose: "",
        batch: null,
        nextDoseDate: null,
        observationMinutes: 30,
      },
    });
  }

  return (
    <div className="space-y-5">
      {/* Triggers */}
      <div>
        <h4 className="mb-2 text-xs font-bold uppercase tracking-wide text-[#1E7A84]">
          Gatilhos Identificados
        </h4>
        {fields.triggers.length > 0 && (
          <div className="mb-2 flex flex-wrap gap-1.5">
            {fields.triggers.map((trigger) => (
              <span
                key={trigger}
                className="inline-flex items-center gap-1.5 rounded-full border border-[#9ED8DF] bg-[#E6F6F8] px-3 py-1 text-xs font-semibold text-[#263547]"
              >
                <span>{trigger}</span>
                {!disabled && (
                  <button
                    type="button"
                    aria-label={`Remover gatilho ${trigger}`}
                    onClick={() => {
                      handleRemoveTrigger(trigger);
                    }}
                    className="text-[#1E7A84] hover:text-[#263547]"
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
              className="flex-1 rounded-lg border border-[#C3E7EC] px-3 py-2 text-sm text-[#263547]"
            />
            <button
              type="button"
              onClick={handleAddTrigger}
              className="rounded-lg bg-[#1E7A84] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#17626A]"
            >
              Adicionar
            </button>
          </div>
        )}
      </div>

      {/* Prick Test */}
      {payload.schemaVersion === 1 ? (
        <div>
          <h4 className="mb-2 text-xs font-bold uppercase tracking-wide text-[#1E7A84]">
            Prick Test (Teste Cutâneo de Puntura)
          </h4>

          {payload.prickTestResults.length > 0 ? (
            <div className="mb-3 overflow-x-auto rounded-xl border border-[#C3E7EC]">
              <table className="min-w-full divide-y divide-[#E6F6F8] text-left text-xs">
                <thead className="bg-[#F4FAFB] text-[#263547]">
                  <tr>
                    <th className="px-3 py-2 font-semibold">Alérgeno</th>
                    <th className="px-3 py-2 font-semibold">Pápula (mm)</th>
                    <th className="px-3 py-2 font-semibold">Resultado</th>
                    {!disabled && <th className="px-3 py-2 text-right font-semibold">Ação</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E6F6F8] bg-white">
                  {payload.prickTestResults.map((row, index) => (
                    <tr key={`${row.allergen}-${index}`}>
                      <td className="px-3 py-2 font-medium text-[#263547]">{row.allergen}</td>
                      <td className="px-3 py-2 text-[#263547]">{row.whealMm} mm</td>
                      <td className="px-3 py-2">
                        <span
                          className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                            row.positive
                              ? "bg-red-100 text-red-800"
                              : "bg-emerald-100 text-emerald-800"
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
                            className="text-xs font-semibold text-red-700 hover:underline"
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
            <p className="mb-2 text-xs text-slate-500">Nenhum resultado de Prick Test registrado.</p>
          )}

          {!disabled && (
            <div className="grid gap-2 rounded-xl border border-[#E6F6F8] bg-[#F4FAFB] p-3 sm:grid-cols-12">
              <input
                type="text"
                value={allergenInput}
                onChange={(event) => {
                  setAllergenInput(event.target.value);
                }}
                placeholder="Alérgeno (ex.: Dermatophagoides pteronyssinus)"
                className="rounded-lg border border-[#C3E7EC] bg-white px-3 py-2 text-xs text-[#263547] sm:col-span-5"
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
                className="rounded-lg border border-[#C3E7EC] bg-white px-3 py-2 text-xs text-[#263547] sm:col-span-2"
              />
              <label className="flex items-center gap-2 rounded-lg border border-[#C3E7EC] bg-white px-3 py-2 text-xs font-semibold text-[#263547] sm:col-span-3">
                <input
                  type="checkbox"
                  checked={positiveInput}
                  onChange={(event) => {
                    setPositiveInput(event.target.checked);
                  }}
                  className="h-4 w-4 accent-[#1E7A84]"
                />
                <span>Positivo</span>
              </label>
              <button
                type="button"
                onClick={handleAddPrickRow}
                className="rounded-lg bg-[#263547] px-3 py-2 text-xs font-semibold text-white hover:bg-[#1B2735] sm:col-span-2"
              >
                + Linha
              </button>
            </div>
          )}
        </div>
      ) : (
        <div>
          <h4 className="mb-2 text-xs font-bold uppercase tracking-wide text-[#1E7A84]">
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

      {/* Immunotherapy */}
      <div className="rounded-xl border border-[#C3E7EC] bg-[#F4FAFB]/60 p-3.5">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h4 className="text-xs font-bold uppercase tracking-wide text-[#1E7A84]">
            Protocolo de Imunoterapia
          </h4>
          {!disabled && (
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#263547]">
              <input
                type="checkbox"
                checked={hasImmunotherapy}
                onChange={(event) => {
                  handleToggleImmunotherapy(event.target.checked);
                }}
                className="h-4 w-4 accent-[#1E7A84]"
              />
              <span>Incluir protocolo neste atendimento</span>
            </label>
          )}
        </div>

        {hasImmunotherapy && fields.immunotherapyProtocol ? (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <div className="lg:col-span-2">
              <label className="mb-1 block text-xs font-semibold text-[#263547]">
                Vacina / Extrato *
              </label>
              <input
                type="text"
                disabled={disabled}
                value={fields.immunotherapyProtocol.vaccineName}
                onChange={(event) => {
                  if (!fields.immunotherapyProtocol) return;
                  update({
                    immunotherapyProtocol: {
                      ...fields.immunotherapyProtocol,
                      vaccineName: event.target.value,
                    },
                  });
                }}
                placeholder="Ex.: Extrato de ácaros 1:100"
                className="w-full rounded-lg border border-[#C3E7EC] bg-white px-3 py-2 text-xs text-[#263547] disabled:bg-slate-50"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-[#263547]">
                Dose *
              </label>
              <input
                type="text"
                disabled={disabled}
                value={fields.immunotherapyProtocol.dose}
                onChange={(event) => {
                  if (!fields.immunotherapyProtocol) return;
                  update({
                    immunotherapyProtocol: {
                      ...fields.immunotherapyProtocol,
                      dose: event.target.value,
                    },
                  });
                }}
                placeholder="Ex.: 0,3 mL SC"
                className="w-full rounded-lg border border-[#C3E7EC] bg-white px-3 py-2 text-xs text-[#263547] disabled:bg-slate-50"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-[#263547]">
                Lote
              </label>
              <input
                type="text"
                disabled={disabled}
                value={fields.immunotherapyProtocol.batch ?? ""}
                onChange={(event) => {
                  if (!fields.immunotherapyProtocol) return;
                  const val = event.target.value;
                  update({
                    immunotherapyProtocol: {
                      ...fields.immunotherapyProtocol,
                      batch: val.trim().length === 0 ? null : val,
                    },
                  });
                }}
                placeholder="Lote"
                className="w-full rounded-lg border border-[#C3E7EC] bg-white px-3 py-2 text-xs text-[#263547] disabled:bg-slate-50"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-[#263547]">
                Observação (min)
              </label>
              <input
                type="number"
                min={0}
                max={480}
                disabled={disabled}
                value={fields.immunotherapyProtocol.observationMinutes ?? ""}
                onChange={(event) => {
                  if (!fields.immunotherapyProtocol) return;
                  update({
                    immunotherapyProtocol: {
                      ...fields.immunotherapyProtocol,
                      observationMinutes: parseOptionalInt(event.target.value),
                    },
                  });
                }}
                placeholder="30"
                className="w-full rounded-lg border border-[#C3E7EC] bg-white px-3 py-2 text-xs text-[#263547] disabled:bg-slate-50"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-semibold text-[#263547]">
                Próxima Dose (AAAA-MM-DD)
              </label>
              <input
                type="date"
                disabled={disabled}
                value={fields.immunotherapyProtocol.nextDoseDate ?? ""}
                onChange={(event) => {
                  if (!fields.immunotherapyProtocol) return;
                  const val = event.target.value;
                  update({
                    immunotherapyProtocol: {
                      ...fields.immunotherapyProtocol,
                      nextDoseDate: val.trim().length === 0 ? null : val,
                    },
                  });
                }}
                className="w-full rounded-lg border border-[#C3E7EC] bg-white px-3 py-2 text-xs text-[#263547] disabled:bg-slate-50"
              />
            </div>
          </div>
        ) : (
          <p className="text-xs text-slate-500">
            Nenhum protocolo de imunoterapia registrado neste atendimento.
          </p>
        )}
      </div>

      {/* Anaphylaxis Action Plan */}
      <div>
        <label className="mb-1 block text-xs font-semibold text-[#263547]">
          Plano de Ação de Anafilaxia
        </label>
        <textarea
          rows={3}
          disabled={disabled}
          value={fields.anaphylaxisActionPlan ?? ""}
          onChange={(event) => {
            const val = event.target.value;
            update({
              anaphylaxisActionPlan: val.trim().length === 0 ? null : val,
            });
          }}
          placeholder="Orientações de emergência, uso de adrenalina autoinjetável, sinais de alarme e procura imediata de pronto-socorro..."
          className="w-full rounded-xl border border-[#C3E7EC] px-3 py-2 text-sm text-[#263547] disabled:bg-slate-50"
        />
      </div>

      <PediatricDoseCalculator />
    </div>
  );
}

