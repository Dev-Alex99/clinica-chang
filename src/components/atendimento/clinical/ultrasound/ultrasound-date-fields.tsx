"use client";

import { useId } from "react";
import type { UltrasoundDateField } from "@/lib/clinical/ultrasound/date-field";
import { datePtBr, isIsoDate } from "@/lib/clinical/ultrasound/date-field";
import { USG_INPUT_CLASS } from "./ultrasound-fields";

interface DateFieldInputProps {
  readonly field: UltrasoundDateField;
  readonly value: string | null;
  /** The consultation date (`AAAA-MM-DD`), offered for a field that defaults to today. */
  readonly referenceDate: string;
  readonly disabled: boolean;
  readonly onChange: (date: string | null) => void;
}

function DateFieldInput({ field, value, referenceDate, disabled, onChange }: DateFieldInputProps) {
  const inputId = useId();
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={inputId} className="text-xs font-semibold text-neutral-900">
        {field.labelPt}
      </label>
      <input
        id={inputId}
        type="date"
        disabled={disabled}
        value={value ?? ""}
        onChange={(event) => {
          const next = event.target.value;
          if (next === "") onChange(null);
          else if (isIsoDate(next)) onChange(next);
        }}
        className={USG_INPUT_CLASS}
      />
      {field.defaultsToToday && value === null && !disabled && (
        <button
          type="button"
          onClick={() => {
            onChange(referenceDate);
          }}
          aria-label={`${field.labelPt}: usar a data da consulta (${datePtBr(referenceDate)})`}
          className="self-start rounded-md border border-primary-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-primary-700 hover:bg-primary-50"
        >
          {`Usar a data da consulta (${datePtBr(referenceDate)})`}
        </button>
      )}
    </div>
  );
}

interface DateFieldsProps {
  readonly fields: readonly UltrasoundDateField[];
  readonly dates: Readonly<Record<string, string>>;
  readonly referenceDate: string;
  readonly disabled: boolean;
  readonly onChange: (fieldId: string, date: string | null) => void;
}

/** The exam's date fields (DUM, exam date) that its date calculators read. */
export function UltrasoundDateFields({
  fields,
  dates,
  referenceDate,
  disabled,
  onChange,
}: DateFieldsProps) {
  if (fields.length === 0) return null;
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {fields.map((field) => (
        <DateFieldInput
          key={field.id}
          field={field}
          value={dates[field.id] ?? null}
          referenceDate={referenceDate}
          disabled={disabled}
          onChange={(date) => {
            onChange(field.id, date);
          }}
        />
      ))}
    </div>
  );
}
