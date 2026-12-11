"use client";

import { memo, useId } from "react";
import { getTodayBahiaDateString } from "@/components/shared/quick-schedule-modal";
import type { VitalsInput } from "@/lib/clinical/clinical-schemas";
import {
  bodyMassIndex,
  isUnderTwoYearsOld,
  VITAL_SIGN_CODES,
  VITAL_SIGN_DEFINITIONS,
} from "@/lib/clinical/vital-sign-codes";
import type { VitalSignCode } from "@/lib/clinical/vital-sign-codes";
import { useDraftField } from "./draft-store";
import type { DraftStore } from "./draft-store";
import { formatVitalNumber, LatestVitalSignsCard } from "./latest-vital-signs-card";
import { VITALS_SHORTCUT_TARGET } from "./workspace-shortcuts";

const PLACEHOLDERS: Readonly<Record<VitalSignCode, string>> = {
  BP_SYSTOLIC: "120",
  BP_DIASTOLIC: "80",
  HEART_RATE: "72",
  RESPIRATORY_RATE: "16",
  TEMPERATURE: "36.5",
  SPO2: "98",
  WEIGHT: "70.5",
  HEIGHT: "170",
  CAPILLARY_GLUCOSE: "95",
  HEAD_CIRCUMFERENCE: "35",
};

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

interface VitalSignsSectionProps {
  readonly store: DraftStore;
  readonly patientId: string;
  /** `YYYY-MM-DD`; the head circumference is asked only before the second birthday. */
  readonly patientBirthDate: string;
  readonly disabled: boolean;
}

/**
 * "Sinais vitais" of the O section, common to every medical specialty (spec 03, D2), with the BMI
 * of the values typed and the latest signed values of the patient. Re-renders only when the
 * draft's vital signs change.
 */
export const VitalSignsSection = memo(function VitalSignsSection({
  store,
  patientId,
  patientBirthDate,
  disabled,
}: VitalSignsSectionProps) {
  const idPrefix = useId();
  const vitals = useDraftField(store, "vitalSigns");
  const bmi = bodyMassIndex(vitals.weightKg, vitals.heightCm);
  const showsHeadCircumference = isUnderTwoYearsOld(patientBirthDate, getTodayBahiaDateString());
  const codes = VITAL_SIGN_CODES.filter((code) => code !== "HEAD_CIRCUMFERENCE" || showsHeadCircumference);

  return (
    <div className="space-y-2" data-shortcut-target={VITALS_SHORTCUT_TARGET}>
      <div className="flex items-center justify-between">
        <h4 className="text-xs font-bold uppercase tracking-wide text-[#1E7A84]">Sinais vitais</h4>
        {bmi !== null && (
          <span className="rounded-full border border-[#9ED8DF] bg-[#E6F6F8] px-2.5 py-0.5 text-xs font-semibold tabular-nums text-[#263547]">
            {`IMC: ${formatVitalNumber(bmi)} kg/m²`}
          </span>
        )}
      </div>

      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
        {codes.map((code) => {
          const definition = VITAL_SIGN_DEFINITIONS[code];
          const inputId = `${idPrefix}-${definition.field}`;
          const parse = definition.integer ? parseOptionalInt : parseOptionalFloat;
          return (
            <div key={code}>
              <label htmlFor={inputId} className="mb-1 block text-[11px] font-semibold text-[#263547]">
                {definition.labelPt}
              </label>
              <input
                id={inputId}
                type="number"
                step={definition.integer ? undefined : "0.1"}
                min={definition.min}
                max={definition.max}
                disabled={disabled}
                value={vitals[definition.field] ?? ""}
                onChange={(event) => {
                  const value = parse(event.target.value);
                  store.updateField("vitalSigns", (previous): VitalsInput => ({ ...previous, [definition.field]: value }));
                }}
                placeholder={PLACEHOLDERS[code]}
                className={VITAL_INPUT_CLASS}
              />
            </div>
          );
        })}
      </div>

      <LatestVitalSignsCard patientId={patientId} refreshKey={disabled ? "read-only" : "editing"} />
    </div>
  );
});
