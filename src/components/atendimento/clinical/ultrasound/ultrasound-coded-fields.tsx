"use client";

import { useId } from "react";
import type { UltrasoundCodedField } from "@/lib/clinical/ultrasound/coded-field";
import { codedValue } from "@/lib/clinical/ultrasound/report-evaluation";
import type { UltrasoundReportValues } from "@/lib/clinical/ultrasound/report-payload";
import { USG_INPUT_CLASS } from "./ultrasound-fields";

interface CodedFieldSelectProps {
  readonly field: UltrasoundCodedField;
  readonly value: string | null;
  readonly disabled: boolean;
  readonly onChange: (code: string | null) => void;
}

/** One coded field (patency, reflux, waveform): its closed answers, or none. */
function CodedFieldSelect({ field, value, disabled, onChange }: CodedFieldSelectProps) {
  const selectId = useId();
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={selectId} className="text-xs font-semibold text-neutral-900">
        {field.labelPt}
      </label>
      <select
        id={selectId}
        disabled={disabled}
        value={value ?? ""}
        onChange={(event) => {
          onChange(event.target.value === "" ? null : event.target.value);
        }}
        className={USG_INPUT_CLASS}
      >
        <option value="">Não informado</option>
        {field.options.map((option) => (
          <option key={option.code} value={option.code}>
            {option.labelPt}
          </option>
        ))}
      </select>
    </div>
  );
}

interface CodedFieldGridProps {
  readonly fields: readonly UltrasoundCodedField[];
  readonly values: UltrasoundReportValues;
  readonly item: number | null;
  readonly disabled: boolean;
  readonly onChange: (fieldId: string, code: string | null) => void;
}

/** The coded fields of one scope (a region, a group item, the whole exam). */
export function CodedFieldGrid({ fields, values, item, disabled, onChange }: CodedFieldGridProps) {
  if (fields.length === 0) return null;
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {fields.map((field) => (
        <CodedFieldSelect
          key={`${field.id}-${String(item)}`}
          field={field}
          value={codedValue(values, field.id, item)}
          disabled={disabled}
          onChange={(code) => {
            onChange(field.id, code);
          }}
        />
      ))}
    </div>
  );
}
