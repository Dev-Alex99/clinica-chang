"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { ReactNode } from "react";
import { useFormContext } from "./form";
import { AlertCircleIcon } from "./icons";

/** Spread these on the one control the Field labels (`<input>`, `<select>` or `<textarea>`). */
export interface FieldControlProps {
  readonly id: string;
  readonly name: string | undefined;
  readonly required: true | undefined;
  readonly className: string;
  readonly "aria-describedby": string | undefined;
  readonly "aria-invalid": true | undefined;
}

export interface FieldProps {
  /** Sentence case, the unit in the label when there is one ("Peso (kg)"). */
  readonly label: string;
  /**
   * The control's `name`, which is also the API path a 422 names: inside a `Form`, the Field
   * shows the form's error for it (`errors[name]`) and the kit's constraint messages.
   */
  readonly name?: string | undefined;
  /** Marks the label and makes the control `required`; the `Form` says so in pt-BR. */
  readonly required?: boolean | undefined;
  /** Format or reference range, shown above the control so a keyboard never hides it. */
  readonly hint?: string | undefined;
  /** The current validation message; shown once the field was changed and left, or submitted. */
  readonly error?: string | undefined;
  readonly children: (control: FieldControlProps) => ReactNode;
}

const CONTROL_CLASS =
  "block w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900 " +
  "placeholder:text-neutral-500 pointer-coarse:min-h-11 " +
  "focus-visible:border-primary-600 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent-600 " +
  "disabled:cursor-not-allowed disabled:bg-neutral-100 " +
  "aria-[invalid=true]:border-danger-600 aria-[invalid=true]:bg-danger-bg";

/**
 * The mark a required field's label carries; the control's `required` tells assistive tech. A
 * group of controls (a fieldset) puts it in its legend.
 */
export function RequiredMark() {
  return (
    <span aria-hidden="true" className="text-neutral-500">
      {" *"}
    </span>
  );
}

/**
 * A labelled form control whose error appears only after interaction (leaving the field after
 * changing it, or submitting), as the "validate after interaction" pattern asks: no red while
 * the user is still typing, nor on a field they only passed through.
 */
export function Field({ label, name, required = false, hint, error, children }: FieldProps) {
  const id = useId();
  const form = useFormContext();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const wrapperRef = useRef<HTMLDivElement>(null);
  const [interacted, setInteracted] = useState(false);
  // A blur counts only after the user changed the value: a focus that comes and goes on its own
  // (autofocus, StrictMode running effects twice, tabbing through) is not an interaction.
  const changedRef = useRef(false);

  useEffect(() => {
    const wrapper = wrapperRef.current;
    if (wrapper === null) return;
    const form = wrapper.closest("form");
    const markInteracted = (): void => setInteracted(true);
    // `invalid` does not bubble: listen in the capture phase for the browser's own checks.
    wrapper.addEventListener("invalid", markInteracted, true);
    form?.addEventListener("submit", markInteracted, true);
    return () => {
      wrapper.removeEventListener("invalid", markInteracted, true);
      form?.removeEventListener("submit", markInteracted, true);
    };
  }, []);

  const message = error ?? form?.errorFor(id, name);
  const showError =
    (interacted || form?.attempted === true) && message !== undefined && message.length > 0;
  const describedBy = [hint === undefined ? undefined : hintId, showError ? errorId : undefined]
    .filter((value) => value !== undefined)
    .join(" ");

  return (
    <div
      ref={wrapperRef}
      className="flex flex-col gap-1"
      onChange={() => {
        changedRef.current = true;
      }}
      onBlur={() => {
        if (changedRef.current) setInteracted(true);
      }}
    >
      <label htmlFor={id} className="text-sm font-medium text-neutral-800">
        {label}
        {required ? <RequiredMark /> : null}
      </label>
      {hint === undefined ? null : (
        <p id={hintId} className="text-xs text-neutral-600">
          {hint}
        </p>
      )}
      {children({
        id,
        name,
        required: required ? true : undefined,
        className: CONTROL_CLASS,
        "aria-describedby": describedBy.length > 0 ? describedBy : undefined,
        "aria-invalid": showError ? true : undefined,
      })}
      {showError ? (
        <p id={errorId} className="flex items-start gap-1 text-sm text-danger-text">
          <span className="mt-0.5">
            <AlertCircleIcon size="sm" />
          </span>
          {message}
        </p>
      ) : null}
    </div>
  );
}
