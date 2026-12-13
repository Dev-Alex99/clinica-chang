"use client";

import { memo } from "react";
import { getTodayBahiaDateString } from "@/components/shared/quick-schedule-modal";
import { Field } from "@/components/ui/field";
import type { VitalsInput } from "@/lib/clinical/clinical-schemas";
import {
  bodyMassIndex,
  isUnderTwoYearsOld,
  VITAL_SIGN_CODES,
  VITAL_SIGN_DEFINITIONS,
} from "@/lib/clinical/vital-sign-codes";
import type { VitalSignCode, VitalsField } from "@/lib/clinical/vital-sign-codes";
import { useDraftFieldError } from "../draft-field-errors";
import { useDraftField } from "./draft-store";
import type { DraftStore } from "./draft-store";
import { formatVitalNumber } from "./latest-vital-signs-card";
import { VITALS_SHORTCUT_TARGET } from "./workspace-shortcuts";

/** For the older structured fields that still paint their own inputs (follow-up days, allergy plan). */
export const VITAL_INPUT_CLASS =
  "w-full rounded-lg border border-neutral-200 px-2.5 py-1.5 text-xs tabular-nums text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-accent disabled:bg-neutral-50";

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
  /** `YYYY-MM-DD`; the head circumference is asked only before the second birthday. */
  readonly patientBirthDate: string;
  readonly disabled: boolean;
}

/**
 * "Sinais vitais" of the O section, common to every medical specialty (spec 03, D2), with the BMI
 * of the values typed (the latest values are in the patient summary). Re-renders only when the
 * draft's vital signs change.
 */
export const VitalSignsSection = memo(function VitalSignsSection({
  store,
  patientBirthDate,
  disabled,
}: VitalSignsSectionProps) {
  const vitals = useDraftField(store, "vitalSigns");
  const bmi = bodyMassIndex(vitals.weightKg, vitals.heightCm);
  const showsHeadCircumference = isUnderTwoYearsOld(patientBirthDate, getTodayBahiaDateString());
  const codes = VITAL_SIGN_CODES.filter(
    (code) => code !== "HEAD_CIRCUMFERENCE" || showsHeadCircumference,
  );

  return (
    <div className="space-y-2" data-shortcut-target={VITALS_SHORTCUT_TARGET}>
      <div className="flex items-center justify-between gap-2">
        <h4 className="text-sm font-semibold text-neutral-900">Sinais vitais</h4>
        {bmi !== null && (
          <span className="rounded-full border border-neutral-200 bg-neutral-100 px-2 py-0.5 text-xs font-medium tabular-nums text-neutral-800">
            {`IMC: ${formatVitalNumber(bmi)} kg/m²`}
          </span>
        )}
      </div>

      {/* No placeholder: an empty field must never show a number that reads as measured (D4). */}
      {/* `items-end`: a label that wraps ("Glicemia capilar (mg/dL)") keeps the row's inputs aligned. */}
      <div className="grid grid-cols-2 items-end gap-3 sm:grid-cols-3">
        {codes.map((code) => (
          <VitalSignField
            key={code}
            code={code}
            value={vitals[VITAL_SIGN_DEFINITIONS[code].field]}
            disabled={disabled}
            onChange={(field, value) => {
              store.updateField("vitalSigns", (previous): VitalsInput => ({
                ...previous,
                [field]: value,
              }));
            }}
          />
        ))}
      </div>
    </div>
  );
});

interface VitalSignFieldProps {
  readonly code: VitalSignCode;
  readonly value: number | null | undefined;
  readonly disabled: boolean;
  readonly onChange: (field: VitalsField, value: number | null) => void;
}

/** One vital sign: the unit is in the label ("Peso (kg)"), the empty field shows nothing. */
function VitalSignField({ code, value, disabled, onChange }: VitalSignFieldProps) {
  const definition = VITAL_SIGN_DEFINITIONS[code];
  const parse = definition.integer ? parseOptionalInt : parseOptionalFloat;
  // The API path of the value, so a refused save marks this field (QA 08/02).
  const name = `vitalSigns.${definition.field}`;
  const error = useDraftFieldError(name);
  return (
    <Field label={definition.labelPt} name={name} error={error}>
      {(control) => (
        <input
          {...control}
          type="number"
          inputMode={definition.integer ? "numeric" : "decimal"}
          step={definition.integer ? undefined : "0.1"}
          min={definition.min}
          max={definition.max}
          disabled={disabled}
          value={value ?? ""}
          onChange={(event) => {
            onChange(definition.field, parse(event.target.value));
          }}
          className={`${control.className} tabular-nums`}
        />
      )}
    </Field>
  );
}
