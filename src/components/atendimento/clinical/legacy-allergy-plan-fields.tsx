"use client";

import { DateField } from "@/components/ui/date-field";
import type { AlergologiaV1Payload } from "@/lib/clinical/clinical-schemas";
import { parseOptionalInt } from "./vital-signs-section";
import { RequiredMark } from "@/components/ui/field";

/** The v1 fields that v2 replaced with immunotherapy courses and the anaphylaxis plan document. */
type AllergyV1PlanFields = Pick<
  AlergologiaV1Payload,
  "immunotherapyProtocol" | "anaphylaxisActionPlan"
>;

interface LegacyAllergyPlanFieldsProps {
  readonly fields: AllergyV1PlanFields;
  readonly disabled: boolean;
  readonly onChange: (patch: Partial<AllergyV1PlanFields>) => void;
}

/**
 * The single-object immunotherapy protocol and free-text anaphylaxis plan of an Alergologia v1
 * prontuário. Alergologia v2 records them in immunotherapy courses and the anaphylaxis action
 * plan document instead (spec 04, D7).
 */
export function LegacyAllergyPlanFields({
  fields,
  disabled,
  onChange,
}: LegacyAllergyPlanFieldsProps) {
  const hasImmunotherapy =
    fields.immunotherapyProtocol !== null && fields.immunotherapyProtocol !== undefined;

  function handleToggleImmunotherapy(enabled: boolean): void {
    if (!enabled) {
      onChange({
        immunotherapyProtocol: null,
      });
      return;
    }
    onChange({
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
    <>
      {/* Immunotherapy */}
      <div className="rounded-lg border border-neutral-200 bg-neutral-50/60 p-3.5">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h4 className="text-xs font-bold uppercase tracking-wide text-primary-700">
            Protocolo de Imunoterapia
          </h4>
          {!disabled && (
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-neutral-900">
              <input
                type="checkbox"
                checked={hasImmunotherapy}
                onChange={(event) => {
                  handleToggleImmunotherapy(event.target.checked);
                }}
                className="h-4 w-4 accent-primary-600"
              />
              <span>Incluir protocolo neste atendimento</span>
            </label>
          )}
        </div>

        {hasImmunotherapy && fields.immunotherapyProtocol ? (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <div className="lg:col-span-2">
              <label className="mb-1 block text-xs font-semibold text-neutral-900">
                Vacina / Extrato
                <RequiredMark />
              </label>
              <input
                type="text"
                disabled={disabled}
                value={fields.immunotherapyProtocol.vaccineName}
                onChange={(event) => {
                  if (!fields.immunotherapyProtocol) return;
                  onChange({
                    immunotherapyProtocol: {
                      ...fields.immunotherapyProtocol,
                      vaccineName: event.target.value,
                    },
                  });
                }}
                placeholder="Ex.: Extrato de ácaros 1:100"
                className="w-full rounded-lg border border-neutral-200 bg-white px-3 py-2 text-xs text-neutral-900 disabled:bg-neutral-50"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-neutral-900">
                Dose
                <RequiredMark />
              </label>
              <input
                type="text"
                disabled={disabled}
                value={fields.immunotherapyProtocol.dose}
                onChange={(event) => {
                  if (!fields.immunotherapyProtocol) return;
                  onChange({
                    immunotherapyProtocol: {
                      ...fields.immunotherapyProtocol,
                      dose: event.target.value,
                    },
                  });
                }}
                placeholder="Ex.: 0,3 mL SC"
                className="w-full rounded-lg border border-neutral-200 bg-white px-3 py-2 text-xs text-neutral-900 disabled:bg-neutral-50"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-neutral-900">Lote</label>
              <input
                type="text"
                disabled={disabled}
                value={fields.immunotherapyProtocol.batch ?? ""}
                onChange={(event) => {
                  if (!fields.immunotherapyProtocol) return;
                  const val = event.target.value;
                  onChange({
                    immunotherapyProtocol: {
                      ...fields.immunotherapyProtocol,
                      batch: val.trim().length === 0 ? null : val,
                    },
                  });
                }}
                placeholder="Lote"
                className="w-full rounded-lg border border-neutral-200 bg-white px-3 py-2 text-xs text-neutral-900 disabled:bg-neutral-50"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-neutral-900">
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
                  onChange({
                    immunotherapyProtocol: {
                      ...fields.immunotherapyProtocol,
                      observationMinutes: parseOptionalInt(event.target.value),
                    },
                  });
                }}
                placeholder="30"
                className="w-full rounded-lg border border-neutral-200 bg-white px-3 py-2 text-xs text-neutral-900 disabled:bg-neutral-50"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-semibold text-neutral-900">
                Próxima Dose
              </label>
              <DateField
                disabled={disabled}
                value={fields.immunotherapyProtocol.nextDoseDate ?? ""}
                onValueChange={(val) => {
                  if (!fields.immunotherapyProtocol) return;
                  onChange({
                    immunotherapyProtocol: {
                      ...fields.immunotherapyProtocol,
                      nextDoseDate: val.trim().length === 0 ? null : val,
                    },
                  });
                }}
                className="w-full rounded-lg border border-neutral-200 bg-white px-3 py-2 text-xs text-neutral-900 disabled:bg-neutral-50"
              />
            </div>
          </div>
        ) : (
          <p className="text-xs text-neutral-500">
            Nenhum protocolo de imunoterapia registrado neste atendimento.
          </p>
        )}
      </div>

      {/* Anaphylaxis Action Plan */}
      <div>
        <label className="mb-1 block text-xs font-semibold text-neutral-900">
          Plano de Ação de Anafilaxia
        </label>
        <textarea
          rows={3}
          disabled={disabled}
          value={fields.anaphylaxisActionPlan ?? ""}
          onChange={(event) => {
            const val = event.target.value;
            onChange({
              anaphylaxisActionPlan: val.trim().length === 0 ? null : val,
            });
          }}
          placeholder="Orientações de emergência, uso de adrenalina autoinjetável, sinais de alarme e procura imediata de pronto-socorro..."
          className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm text-neutral-900 disabled:bg-neutral-50"
        />
      </div>
    </>
  );
}
