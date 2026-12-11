"use client";

import { useId } from "react";
import type { ReactNode } from "react";
import type { VitalsInput } from "@/lib/clinical/clinical-schemas";
import { VITALS_SHORTCUT_TARGET } from "./workspace-shortcuts";

type VitalField = keyof VitalsInput;

const VITAL_INPUTS: readonly {
  readonly field: VitalField;
  readonly label: string;
  readonly min: number;
  readonly max: number;
  /** Decimal fields accept a comma or a dot; the others are whole numbers. */
  readonly step?: string;
  readonly placeholder: string;
}[] = [
  { field: "bpSystolic", label: "PA Sistólica (mmHg)", min: 30, max: 350, placeholder: "120" },
  { field: "bpDiastolic", label: "PA Diastólica (mmHg)", min: 20, max: 250, placeholder: "80" },
  { field: "heartRate", label: "FC (bpm)", min: 20, max: 300, placeholder: "72" },
  { field: "temperatureC", label: "Temp. (°C)", min: 30, max: 45, step: "0.1", placeholder: "36.5" },
  { field: "spo2", label: "SpO2 (%)", min: 50, max: 100, placeholder: "98" },
  { field: "weightKg", label: "Peso (kg)", min: 0.5, max: 500, step: "0.1", placeholder: "70.5" },
  { field: "heightCm", label: "Altura (cm)", min: 20, max: 300, step: "0.5", placeholder: "170" },
];

export const VITAL_INPUT_CLASS =
  "w-full rounded-lg border border-[#C3E7EC] px-2.5 py-1.5 text-xs tabular-nums text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF] disabled:bg-slate-50";

export function parseOptionalInt(value: string): number | null {
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return null;
  }
  const parsed = Number.parseInt(trimmed, 10);
  return Number.isNaN(parsed) ? null : parsed;
}

function parseOptionalFloat(value: string): number | null {
  const trimmed = value.trim().replace(",", ".");
  if (trimmed.length === 0) {
    return null;
  }
  const parsed = Number.parseFloat(trimmed);
  return Number.isNaN(parsed) ? null : parsed;
}

function calculateBmi(vitals: VitalsInput): string | null {
  const weight = vitals.weightKg;
  const heightCm = vitals.heightCm;
  if (
    weight === undefined ||
    weight === null ||
    heightCm === undefined ||
    heightCm === null ||
    heightCm <= 0
  ) {
    return null;
  }
  const heightM = heightCm / 100;
  const bmi = weight / (heightM * heightM);
  return Number.isFinite(bmi) ? bmi.toFixed(1) : null;
}

interface VitalSignsSectionProps {
  readonly vitals: VitalsInput;
  readonly disabled: boolean;
  readonly onChange: (next: VitalsInput) => void;
  /** Extra fields shown at the end of the grid, such as the follow-up days. */
  readonly trailing?: ReactNode;
}

/** Vital signs and anthropometry, with the BMI computed from weight and height. */
export function VitalSignsSection({ vitals, disabled, onChange, trailing }: VitalSignsSectionProps) {
  const idPrefix = useId();
  const bmi = calculateBmi(vitals);

  return (
    <div data-shortcut-target={VITALS_SHORTCUT_TARGET}>
      <div className="mb-2 flex items-center justify-between">
        <h4 className="text-xs font-bold uppercase tracking-wide text-[#1E7A84]">
          Sinais Vitais e Antropometria
        </h4>
        {bmi !== null && (
          <span className="rounded-full border border-[#9ED8DF] bg-[#E6F6F8] px-2.5 py-0.5 text-xs font-semibold tabular-nums text-[#263547]">
            IMC: {bmi} kg/m²
          </span>
        )}
      </div>

      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 xl:grid-cols-6">
        {VITAL_INPUTS.map((input) => {
          const inputId = `${idPrefix}-${input.field}`;
          const parse = input.step === undefined ? parseOptionalInt : parseOptionalFloat;
          return (
            <div key={input.field}>
              <label
                htmlFor={inputId}
                className="mb-1 block text-[11px] font-semibold text-[#263547]"
              >
                {input.label}
              </label>
              <input
                id={inputId}
                type="number"
                step={input.step}
                min={input.min}
                max={input.max}
                disabled={disabled}
                value={vitals[input.field] ?? ""}
                onChange={(event) => {
                  onChange({ ...vitals, [input.field]: parse(event.target.value) });
                }}
                placeholder={input.placeholder}
                className={VITAL_INPUT_CLASS}
              />
            </div>
          );
        })}
        {trailing}
      </div>
    </div>
  );
}
