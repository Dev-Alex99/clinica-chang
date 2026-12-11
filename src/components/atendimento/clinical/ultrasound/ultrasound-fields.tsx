"use client";

import { useId, useState } from "react";
import type {
  UltrasoundExamDefinition,
  UltrasoundMeasurement,
} from "@/lib/clinical/ultrasound/exam-definition";
import {
  computeCalculators,
  computeFormulas,
  formatCalculatorOutcome,
  formatFormulaResult,
  measurementValue,
} from "@/lib/clinical/ultrasound/report-evaluation";
import type { UltrasoundReportValues } from "@/lib/clinical/ultrasound/report-payload";

/** The renderer's input styles, shared by its fields. */
export const USG_INPUT_CLASS =
  "w-full rounded-lg border border-neutral-200 bg-white px-2.5 py-1.5 text-sm text-neutral-900 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary-600 disabled:bg-neutral-50";

const NUMBER_PT_BR = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 2 });

/** A typed number in pt-BR ("2,5") or with a dot; `undefined` when it is not a number. */
function parseDecimal(text: string): number | null | undefined {
  const trimmed = text.trim();
  if (trimmed.length === 0) return null;
  if (!/^\d+([.,]\d+)?$/.test(trimmed)) return undefined;
  return Number(trimmed.replace(",", "."));
}

function textOf(value: number | null): string {
  return value === null ? "" : String(value).replace(".", ",");
}

interface MeasurementFieldProps {
  readonly measurement: UltrasoundMeasurement;
  readonly value: number | null;
  readonly disabled: boolean;
  readonly onChange: (value: number | null) => void;
}

/**
 * One measurement with its unit and plausible range. While focused the typed text is kept as is
 * ("2,"); the payload only changes with a number or an empty field. The server checks the range.
 */
export function MeasurementField({
  measurement,
  value,
  disabled,
  onChange,
}: MeasurementFieldProps) {
  const inputId = useId();
  const hintId = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const text = draft ?? textOf(value);
  const invalid = draft !== null && parseDecimal(draft) === undefined;
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={inputId} className="text-xs font-semibold text-neutral-900">
        {`${measurement.labelPt} (${measurement.ucum})`}
      </label>
      <input
        id={inputId}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        disabled={disabled}
        value={text}
        aria-invalid={invalid}
        aria-describedby={hintId}
        onChange={(event) => {
          const next = event.target.value;
          const parsed = parseDecimal(next);
          setDraft(next);
          if (parsed !== undefined) onChange(parsed);
        }}
        onBlur={() => {
          setDraft(null);
        }}
        className={USG_INPUT_CLASS}
      />
      <span id={hintId} className="text-[11px] text-neutral-900/80">
        {invalid
          ? "Use apenas números, com vírgula decimal."
          : `De ${NUMBER_PT_BR.format(measurement.minPlausible)} a ${NUMBER_PT_BR.format(measurement.maxPlausible)} ${measurement.ucum}`}
      </span>
    </div>
  );
}

interface MeasurementGridProps {
  readonly measurements: readonly UltrasoundMeasurement[];
  readonly values: UltrasoundReportValues;
  readonly item: number | null;
  readonly disabled: boolean;
  readonly onChange: (measurementId: string, value: number | null) => void;
}

export function MeasurementGrid({
  measurements,
  values,
  item,
  disabled,
  onChange,
}: MeasurementGridProps) {
  if (measurements.length === 0) return null;
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {measurements.map((measurement) => (
        <MeasurementField
          key={`${measurement.id}-${String(item)}`}
          measurement={measurement}
          value={measurementValue(values, measurement.id, item)}
          disabled={disabled}
          onChange={(value) => {
            onChange(measurement.id, value);
          }}
        />
      ))}
    </div>
  );
}

interface ComputedValuesProps {
  readonly definition: UltrasoundExamDefinition;
  readonly values: UltrasoundReportValues;
  /** The group and item shown, or `null`/`null` for the exam-wide values. */
  readonly groupId: string | null;
  readonly item: number | null;
}

/** Formulas and cited calculators of one scope, recomputed on every keystroke and never stored. */
export function ComputedValues({ definition, values, groupId, item }: ComputedValuesProps) {
  const formulas = computeFormulas(definition, values).filter(
    (entry) => entry.formula.groupId === groupId && entry.item === item,
  );
  const calculators = computeCalculators(definition, values).filter(
    (entry) => entry.citation.groupId === groupId && entry.item === item,
  );
  if (formulas.length === 0 && calculators.length === 0) return null;
  return (
    <dl
      className="grid gap-x-4 gap-y-1 rounded-lg bg-primary-50/60 px-3 py-2 text-xs sm:grid-cols-2"
      aria-live="polite"
    >
      {formulas.map((entry) => (
        <div key={`${entry.formula.id}-${String(entry.item)}`} className="flex flex-wrap gap-1">
          <dt className="font-semibold text-neutral-900">{`${entry.formula.labelPt} (calculado):`}</dt>
          <dd className="text-primary-700">{formatFormulaResult(entry.formula, entry.result)}</dd>
        </div>
      ))}
      {calculators.map((entry) => (
        <div
          key={`${entry.citation.calculatorId}-${String(entry.item)}`}
          className="flex flex-wrap gap-1"
        >
          <dt className="font-semibold text-neutral-900">{`${entry.labelPt}:`}</dt>
          <dd className="text-primary-700">{formatCalculatorOutcome(entry.outcome)}</dd>
        </div>
      ))}
    </dl>
  );
}
