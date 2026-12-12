"use client";

import { DateField } from "@/components/ui/date-field";
import { useId, useState } from "react";
import type { KeyboardEvent, ReactNode } from "react";
import { codeList, entryList, isVisibleFor } from "@/lib/clinical/forms/form-definition";
import type {
  ChecklistField,
  CodedField,
  ComputedField,
  FormDefinition,
  FormField,
  FormPatientContext,
  FormValue,
  FormValues,
  QuantityField,
  RepeatableField,
  TextField,
} from "@/lib/clinical/forms/form-definition";
import { COMPUTED_FIELD_EVALUATORS } from "@/lib/clinical/forms/form-computations";
import { quantityBounds } from "@/lib/clinical/forms/form-payload-schema";

/**
 * The one renderer of data-driven clinical forms (spec 04, D5; ADR 0005). It paints any
 * `FormDefinition` with native controls, shows only the fields that apply to the patient (age, sex)
 * and reports every change as the form's whole `values`. Keyboard: `Tab` moves between controls
 * and `Enter` picks the focused option (radio or checkbox) without submitting anything.
 */

const INPUT_CLASS =
  "w-full rounded-lg border border-neutral-200 px-2.5 py-1.5 text-sm text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-accent disabled:bg-neutral-50";
const LABEL_CLASS = "mb-1 block text-xs font-semibold text-neutral-900";
const LEGEND_CLASS = "mb-1 text-xs font-semibold text-neutral-900";
const OPTION_CLASS = "inline-flex items-center gap-1.5 py-1 text-sm text-neutral-900";
const BUTTON_CLASS =
  "rounded-lg border border-neutral-200 px-2.5 py-1 text-xs font-semibold text-primary-700 hover:bg-primary-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50";
/** Above this many answers a single-choice field is a `<select>` instead of radios. */
const MAX_RADIO_OPTIONS = 5;

export interface FormRendererProps {
  readonly definition: FormDefinition;
  readonly values: FormValues;
  /** The patient the visibility rules read; without it every field is shown. */
  readonly patient?: FormPatientContext;
  /** The consultation date (`AAAA-MM-DD`, America/Bahia) computed fields are evaluated for. */
  readonly referenceDate: string;
  readonly disabled: boolean;
  readonly onChange: (next: FormValues) => void;
}

interface FieldProps<Field extends FormField> {
  readonly field: Field;
  readonly value: FormValue | undefined;
  /** The values the field lives in (the form's, or its repeatable entry's), for computed inputs. */
  readonly scope: FormValues;
  readonly patient: FormPatientContext | undefined;
  readonly referenceDate: string;
  readonly disabled: boolean;
  readonly onChange: (next: FormValue) => void;
}

/** `Enter` on a radio or checkbox acts like a click, and never submits an enclosing form. */
function clickOnEnter(event: KeyboardEvent<HTMLInputElement>): void {
  if (event.key === "Enter" && !event.nativeEvent.isComposing) {
    event.preventDefault();
    event.currentTarget.click();
  }
}

function withValue(values: FormValues, id: string, value: FormValue): FormValues {
  return { ...values, [id]: value };
}

export function FormRenderer({
  definition,
  values,
  patient,
  referenceDate,
  disabled,
  onChange,
}: FormRendererProps) {
  return (
    <div className="space-y-4">
      {definition.sections
        .filter((section) => isVisibleFor(section.visibility, patient))
        .map((section) => (
          <section key={section.id} aria-label={section.titlePt} className="space-y-3">
            {definition.sections.length > 1 && (
              <h4 className="text-xs font-bold uppercase tracking-wide text-primary-700">
                {section.titlePt}
              </h4>
            )}
            <FieldList
              fields={section.fields}
              values={values}
              patient={patient}
              referenceDate={referenceDate}
              disabled={disabled}
              onChange={onChange}
            />
          </section>
        ))}
    </div>
  );
}

interface FieldListProps {
  readonly fields: readonly FormField[];
  readonly values: FormValues;
  readonly patient: FormPatientContext | undefined;
  readonly referenceDate: string;
  readonly disabled: boolean;
  readonly onChange: (next: FormValues) => void;
}

function FieldList({ fields, values, patient, referenceDate, disabled, onChange }: FieldListProps) {
  return (
    <>
      {fields
        .filter((field) => isVisibleFor(field.visibility, patient))
        .map((field) => (
          <FieldControl
            key={field.id}
            field={field}
            value={values[field.id]}
            scope={values}
            patient={patient}
            referenceDate={referenceDate}
            disabled={disabled}
            onChange={(next) => onChange(withValue(values, field.id, next))}
          />
        ))}
    </>
  );
}

function FieldControl(props: FieldProps<FormField>): ReactNode {
  const { field } = props;
  switch (field.kind) {
    case "quantity":
      return <QuantityControl {...props} field={field} />;
    case "coded":
      return <CodedControl {...props} field={field} />;
    case "date":
      return <DateControl {...props} field={field} />;
    case "text":
      return <TextControl {...props} field={field} />;
    case "checklist":
      return <ChecklistControl {...props} field={field} />;
    case "computed":
      return <ComputedControl {...props} field={field} />;
    case "repeatable":
      return <RepeatableControl {...props} field={field} />;
  }
}

function parseNumber(text: string): number | null {
  const trimmed = text.trim().replace(",", ".");
  if (trimmed.length === 0) {
    return null;
  }
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : null;
}

const NUMBER_PT_BR = new Intl.NumberFormat("pt-BR", {
  maximumFractionDigits: 4,
  useGrouping: false,
});

/**
 * A text input with a decimal keypad: the doctor types "72,5" as written in Brazil, and partial
 * text ("72,") stays on screen while the value it means is reported.
 */
function QuantityControl({ field, value, disabled, onChange }: FieldProps<QuantityField>) {
  const id = useId();
  const hintId = useId();
  const { unit, min, max } = quantityBounds(field);
  const stored = typeof value === "number" ? value : null;
  const [text, setText] = useState(stored === null ? "" : NUMBER_PT_BR.format(stored));
  // A value set from outside (copy, conversion) replaces what is on screen.
  if (parseNumber(text) !== stored) {
    setText(stored === null ? "" : NUMBER_PT_BR.format(stored));
  }
  return (
    <div className="max-w-48">
      <label htmlFor={id} className={LABEL_CLASS}>
        {field.labelPt}
      </label>
      <div className="flex items-center gap-1.5">
        <input
          id={id}
          type="text"
          inputMode="decimal"
          autoComplete="off"
          aria-describedby={hintId}
          disabled={disabled}
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            onChange(parseNumber(event.target.value));
          }}
          className={`${INPUT_CLASS} tabular-nums`}
        />
        <span
          id={hintId}
          className="sr-only"
        >{`De ${NUMBER_PT_BR.format(min)} a ${NUMBER_PT_BR.format(max)} ${unit}`}</span>
        <span className="text-xs text-neutral-900/70">{unit}</span>
      </div>
    </div>
  );
}

function CodedControl({ field, value, disabled, onChange }: FieldProps<CodedField>) {
  const id = useId();
  if (field.multiple === true) {
    const selected = codeList(value);
    return (
      <OptionGroup
        legend={field.labelPt}
        options={field.options.map((option) => ({ id: option.code, labelPt: option.labelPt }))}
        selected={selected}
        type="checkbox"
        disabled={disabled}
        onToggle={(code) =>
          onChange(
            selected.includes(code)
              ? selected.filter((item) => item !== code)
              : [...selected, code],
          )
        }
      />
    );
  }
  const current = typeof value === "string" ? value : null;
  if (field.options.length > MAX_RADIO_OPTIONS) {
    return (
      <div className="max-w-sm">
        <label htmlFor={id} className={LABEL_CLASS}>
          {field.labelPt}
        </label>
        <select
          id={id}
          disabled={disabled}
          value={current ?? ""}
          onChange={(event) => onChange(event.target.value === "" ? null : event.target.value)}
          className={INPUT_CLASS}
        >
          <option value="">Selecione</option>
          {field.options.map((option) => (
            <option key={option.code} value={option.code}>
              {option.labelPt}
            </option>
          ))}
        </select>
      </div>
    );
  }
  return (
    <OptionGroup
      legend={field.labelPt}
      options={field.options.map((option) => ({ id: option.code, labelPt: option.labelPt }))}
      selected={current === null ? [] : [current]}
      type="radio"
      disabled={disabled}
      onToggle={(code) => onChange(code)}
      onClear={current === null ? undefined : () => onChange(null)}
    />
  );
}

interface OptionGroupProps {
  readonly legend: string;
  readonly options: ReadonlyArray<{ readonly id: string; readonly labelPt: string }>;
  readonly selected: readonly string[];
  readonly type: "radio" | "checkbox";
  readonly disabled: boolean;
  readonly onToggle: (id: string) => void;
  /** Radios cannot be unticked: a "Limpar" button clears the answer. */
  readonly onClear?: (() => void) | undefined;
}

function OptionGroup({
  legend,
  options,
  selected,
  type,
  disabled,
  onToggle,
  onClear,
}: OptionGroupProps) {
  const name = useId();
  return (
    <fieldset disabled={disabled}>
      <legend className={LEGEND_CLASS}>{legend}</legend>
      <div className="flex flex-wrap items-center gap-x-4">
        {options.map((option) => (
          <label key={option.id} className={OPTION_CLASS}>
            <input
              type={type}
              name={name}
              value={option.id}
              checked={selected.includes(option.id)}
              onChange={() => onToggle(option.id)}
              onKeyDown={clickOnEnter}
            />
            {option.labelPt}
          </label>
        ))}
        {onClear !== undefined && (
          <button
            type="button"
            className={BUTTON_CLASS}
            onClick={onClear}
            aria-label={`Limpar ${legend}`}
          >
            Limpar
          </button>
        )}
      </div>
    </fieldset>
  );
}

function DateControl({ field, value, disabled, onChange }: FieldProps<FormField>) {
  const id = useId();
  return (
    <div className="max-w-48">
      <label htmlFor={id} className={LABEL_CLASS}>
        {field.labelPt}
      </label>
      <DateField
        id={id}
        disabled={disabled}
        value={typeof value === "string" ? value : ""}
        onValueChange={(nextValue) => onChange(nextValue === "" ? null : nextValue)}
        className={INPUT_CLASS}
      />
    </div>
  );
}

function TextControl({ field, value, disabled, onChange }: FieldProps<TextField>) {
  const id = useId();
  const text = typeof value === "string" ? value : "";
  const change = (next: string): void => onChange(next.trim().length === 0 ? null : next);
  return (
    <div>
      <label htmlFor={id} className={LABEL_CLASS}>
        {field.labelPt}
      </label>
      {field.multiline === true ? (
        <textarea
          id={id}
          rows={3}
          maxLength={field.maxLength}
          disabled={disabled}
          value={text}
          placeholder={field.placeholderPt}
          onChange={(event) => change(event.target.value)}
          className={INPUT_CLASS}
        />
      ) : (
        <input
          id={id}
          type="text"
          maxLength={field.maxLength}
          disabled={disabled}
          value={text}
          placeholder={field.placeholderPt}
          onChange={(event) => change(event.target.value)}
          className={INPUT_CLASS}
        />
      )}
    </div>
  );
}

function ChecklistControl({ field, value, disabled, onChange }: FieldProps<ChecklistField>) {
  const checked = codeList(value);
  return (
    <OptionGroup
      legend={field.labelPt}
      options={field.items}
      selected={checked}
      type="checkbox"
      disabled={disabled}
      onToggle={(item) =>
        onChange(checked.includes(item) ? checked.filter((id) => id !== item) : [...checked, item])
      }
    />
  );
}

function ComputedControl({ field, scope, referenceDate }: FieldProps<ComputedField>) {
  const id = useId();
  const evaluate = COMPUTED_FIELD_EVALUATORS[field.compute];
  const inputs = Object.fromEntries(
    Object.entries(field.inputs).map(([input, fieldId]) => [input, scope[fieldId]]),
  );
  const result = evaluate === undefined ? null : evaluate(inputs, referenceDate);
  return (
    <div>
      <span id={id} className={LABEL_CLASS}>
        {field.labelPt}
      </span>
      <output aria-labelledby={id} className="block text-sm tabular-nums text-neutral-900">
        {result ?? "—"}
      </output>
    </div>
  );
}

function RepeatableControl({
  field,
  value,
  patient,
  referenceDate,
  disabled,
  onChange,
}: FieldProps<RepeatableField>) {
  const entries = entryList(value);
  const replace = (index: number, next: FormValues): void =>
    onChange(entries.map((entry, position) => (position === index ? next : entry)));
  return (
    <fieldset disabled={disabled} className="space-y-2">
      <legend className={LEGEND_CLASS}>{field.labelPt}</legend>
      {entries.map((entry, index) => (
        <fieldset key={index} className="space-y-2 rounded-xl border border-neutral-100 p-3">
          <legend className="px-1 text-xs font-semibold text-neutral-900/80">{`${field.labelPt} ${index + 1}`}</legend>
          <FieldList
            fields={field.fields}
            values={entry}
            patient={patient}
            referenceDate={referenceDate}
            disabled={disabled}
            onChange={(next) => replace(index, next)}
          />
          <button
            type="button"
            className={BUTTON_CLASS}
            onClick={() => onChange(entries.filter((_entry, position) => position !== index))}
          >
            {`Remover ${field.labelPt} ${index + 1}`}
          </button>
        </fieldset>
      ))}
      {entries.length < field.maxItems && (
        <button type="button" className={BUTTON_CLASS} onClick={() => onChange([...entries, {}])}>
          {`Adicionar ${field.labelPt}`}
        </button>
      )}
    </fieldset>
  );
}
