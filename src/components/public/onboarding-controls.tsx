"use client";

import type { HTMLAttributes, ReactNode } from "react";
import { DateField } from "@/components/ui/date-field";
import { Field } from "@/components/ui/field";
import { TOUCH_CONTROL_TEXT } from "./public-page-shell";
import type { OnboardingErrors, OnboardingValues } from "./onboarding-model";

type KeysOfType<T> = {
  [K in keyof OnboardingValues]: OnboardingValues[K] extends T ? K : never;
}[keyof OnboardingValues];

/** The free-text fields (selects and checkboxes have their own controls). */
export type OnboardingTextKey = Exclude<
  KeysOfType<string>,
  "biologicalSex" | "raceColor" | "addressUf"
>;
export type OnboardingFlagKey = KeysOfType<boolean>;

export type UpdateOnboardingValue = <K extends keyof OnboardingValues>(
  key: K,
  value: OnboardingValues[K],
) => void;

/** The form's state as each control needs it. */
export interface OnboardingBinding {
  readonly values: OnboardingValues;
  readonly errors: OnboardingErrors;
  readonly update: UpdateOnboardingValue;
}

export interface OnboardingTextFieldProps {
  readonly form: OnboardingBinding;
  readonly name: OnboardingTextKey;
  readonly label: string;
  readonly hint?: string;
  /** The HTML autofill token; `off` when none describes the field. */
  readonly autoComplete: string;
  readonly type?: "text" | "tel" | "email";
  readonly inputMode?: HTMLAttributes<HTMLInputElement>["inputMode"];
  readonly enterKeyHint?: HTMLAttributes<HTMLInputElement>["enterKeyHint"];
  readonly maxLength?: number;
  readonly placeholder?: string | undefined;
  readonly disabled?: boolean;
  /** Input mask (CPF, telefone, CEP), applied as the patient types. */
  readonly format?: (value: string) => string;
  /** Digits line up: CPF, phone. */
  readonly numeric?: boolean;
  /** Something drawn inside the control's box, such as a lookup spinner. */
  readonly adornment?: ReactNode;
}

export interface OnboardingDateFieldProps {
  readonly form: OnboardingBinding;
  readonly name: OnboardingTextKey;
  readonly label: string;
  /** The HTML autofill token, such as `bday`. */
  readonly autoComplete: string;
}

/** A date typed as dd/mm/aaaa on any phone, stored as `YYYY-MM-DD`. */
export function OnboardingDateField({ form, name, label, autoComplete }: OnboardingDateFieldProps) {
  return (
    <Field label={label} error={form.errors[name]}>
      {(control) => (
        <DateField
          {...control}
          className={`${control.className} ${TOUCH_CONTROL_TEXT} tabular-nums`}
          name={name}
          autoComplete={autoComplete}
          enterKeyHint="next"
          value={form.values[name]}
          onValueChange={(value) => form.update(name, value)}
        />
      )}
    </Field>
  );
}

export function OnboardingTextField({
  form,
  name,
  label,
  hint,
  autoComplete,
  type = "text",
  inputMode,
  enterKeyHint,
  maxLength,
  placeholder,
  disabled = false,
  format,
  numeric = false,
  adornment,
}: OnboardingTextFieldProps) {
  return (
    <Field label={label} hint={hint} error={form.errors[name]}>
      {(control) => (
        <div className="relative">
          <input
            {...control}
            className={`${control.className} ${TOUCH_CONTROL_TEXT}${numeric ? " tabular-nums" : ""}${adornment === undefined ? "" : " pr-9"}`}
            name={name}
            type={type}
            inputMode={inputMode}
            enterKeyHint={enterKeyHint}
            autoComplete={autoComplete}
            autoCapitalize={type === "email" ? "none" : undefined}
            spellCheck={type === "email" ? false : undefined}
            maxLength={maxLength}
            placeholder={placeholder}
            disabled={disabled}
            value={form.values[name]}
            onChange={(event) => {
              const raw = event.target.value;
              form.update(name, format === undefined ? raw : format(raw));
            }}
          />
          {adornment}
        </div>
      )}
    </Field>
  );
}

export interface OnboardingSelectFieldProps<V extends string> {
  readonly label: string;
  readonly name: string;
  readonly autoComplete: string;
  readonly value: V | "";
  readonly options: ReadonlyArray<{ readonly value: V; readonly label: string }>;
  /** Shown first with an empty value when nothing is chosen yet. */
  readonly placeholder?: string | undefined;
  readonly error?: string | undefined;
  readonly onChange: (value: V) => void;
}

export function OnboardingSelectField<V extends string>({
  label,
  name,
  autoComplete,
  value,
  options,
  placeholder,
  error,
  onChange,
}: OnboardingSelectFieldProps<V>) {
  return (
    <Field label={label} error={error}>
      {(control) => (
        <select
          {...control}
          className={`${control.className} ${TOUCH_CONTROL_TEXT}`}
          name={name}
          autoComplete={autoComplete}
          value={value}
          onChange={(event) => {
            const chosen = options.find((option) => option.value === event.target.value);
            if (chosen !== undefined) onChange(chosen.value);
          }}
        >
          {placeholder === undefined ? null : (
            <option value="" disabled>
              {placeholder}
            </option>
          )}
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}

export interface OnboardingCheckboxProps {
  readonly form: OnboardingBinding;
  readonly name: OnboardingFlagKey;
  readonly children: ReactNode;
  /** Runs after the value changes, for fields that depend on this one. */
  readonly onToggle?: (checked: boolean) => void;
}

/** A checkbox whose whole row is a 44 px target; its error appears once the form is submitted. */
export function OnboardingCheckbox({ form, name, children, onToggle }: OnboardingCheckboxProps) {
  const error = form.errors[name];
  const errorId = `onboarding-${name}-error`;
  return (
    <div className="flex flex-col gap-1">
      <label className="flex min-h-11 cursor-pointer items-start gap-3 py-2.5 text-sm text-neutral-800">
        <input
          name={name}
          type="checkbox"
          checked={form.values[name]}
          aria-invalid={error === undefined ? undefined : true}
          aria-describedby={error === undefined ? undefined : errorId}
          onChange={(event) => {
            form.update(name, event.target.checked);
            onToggle?.(event.target.checked);
          }}
          className="mt-0.5 h-5 w-5 shrink-0 accent-primary-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-600"
        />
        <span>{children}</span>
      </label>
      {error === undefined ? null : (
        <p id={errorId} className="text-sm text-danger-text">
          {error}
        </p>
      )}
    </div>
  );
}

/** One group of the form, with its title as the fieldset's legend. */
export function OnboardingSection({
  legend,
  children,
}: {
  readonly legend: string;
  readonly children: ReactNode;
}) {
  return (
    <fieldset className="flex flex-col gap-4 border-t border-neutral-200 pt-6 first-of-type:border-t-0 first-of-type:pt-0">
      <legend className="float-left w-full font-display text-lg font-semibold text-neutral-900">
        {legend}
      </legend>
      {children}
    </fieldset>
  );
}
