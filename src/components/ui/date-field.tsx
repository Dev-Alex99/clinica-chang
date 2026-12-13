"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { InputHTMLAttributes, Ref } from "react";
import { useFormContext } from "./form";
import { caretAfterDigits, countDigits, DATE_TEXT, TIME_TEXT } from "./date-time-text";
import type { MaskedTextSpec } from "./date-time-text";

export interface DateTimeFieldProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  "type" | "value" | "defaultValue" | "onChange" | "min" | "max" | "inputMode" | "pattern"
> {
  /** The stored value: `YYYY-MM-DD` for a date, `HH:mm` for a time, or "" when empty. */
  readonly value: string;
  /**
   * The new stored value, once what the user typed is a complete, valid one; "" while the text
   * is empty, partial or invalid (the field then keeps the text and explains the problem).
   */
  readonly onValueChange: (value: string) => void;
  /** Earliest value accepted, in the stored format. */
  readonly min?: string | undefined;
  /** Latest value accepted, in the stored format. */
  readonly max?: string | undefined;
  readonly ref?: Ref<HTMLInputElement> | undefined;
}

/**
 * How long a field outside a form shows why it refused the text (left or Enter with 31/02)
 * before it puts the last valid value back.
 */
export const DATE_REJECTION_MS = 3000;

function MaskedField({
  spec,
  value,
  onValueChange,
  min,
  max,
  ref: externalRef,
  onBlur,
  onKeyDown,
  placeholder,
  size,
  "aria-invalid": ariaInvalid,
  "aria-describedby": ariaDescribedBy,
  ...rest
}: DateTimeFieldProps & { readonly spec: MaskedTextSpec }) {
  const inForm = useFormContext() !== null;
  const inputRef = useRef<HTMLInputElement | null>(null);
  const setRef = useCallback(
    (node: HTMLInputElement | null) => {
      inputRef.current = node;
      if (typeof externalRef === "function") externalRef(node);
      else if (externalRef !== undefined && externalRef !== null) externalRef.current = node;
    },
    [externalRef],
  );
  const [text, setText] = useState(() => spec.display(value));
  const [seenValue, setSeenValue] = useState(value);
  const caretRef = useRef<number | null>(null);
  // Outside a form: why the text was refused, shown until the last valid value comes back.
  const [rejection, setRejection] = useState<string | null>(null);
  const rejectionId = useId();

  // The caller moved the value (another day picked, a form reset): show it, unless the text
  // already stands for it (the caller is only echoing what the user typed).
  if (value !== seenValue) {
    setSeenValue(value);
    if (spec.parse(text) !== value) {
      setText(spec.display(value));
      setRejection(null);
    }
  }

  useEffect(() => {
    if (rejection === null) return;
    const timer = window.setTimeout(() => {
      setText(spec.display(value));
      setRejection(null);
    }, DATE_REJECTION_MS);
    return () => window.clearTimeout(timer);
  }, [rejection, spec, value]);

  const problemOf = useCallback(
    (candidate: string): string =>
      candidate.length === 0 ? "" : (spec.problem(candidate, min, max) ?? ""),
    [spec, min, max],
  );

  // The Form reads the message through the constraint API (`customError`), as for any control.
  useLayoutEffect(() => {
    inputRef.current?.setCustomValidity(problemOf(text));
  }, [text, problemOf]);

  useLayoutEffect(() => {
    const input = inputRef.current;
    const caret = caretRef.current;
    if (input === null || caret === null || document.activeElement !== input) return;
    caretRef.current = null;
    input.setSelectionRange(caret, caret);
  }, [text]);

  // A filter outside a form has no Field to explain a refused text: it says why for a moment,
  // then puts the last valid value back (QA 08/04, instead of reverting in silence).
  function commit(): void {
    if (inForm) return;
    const problem = problemOf(text);
    if (problem.length > 0) setRejection(problem);
  }

  const describedBy =
    [ariaDescribedBy, rejection === null ? undefined : rejectionId]
      .filter((id) => id !== undefined && id.length > 0)
      .join(" ") || undefined;

  const input = (
    <input
      {...rest}
      ref={setRef}
      aria-invalid={rejection === null ? ariaInvalid : true}
      aria-describedby={describedBy}
      type="text"
      inputMode="numeric"
      placeholder={placeholder ?? spec.placeholder}
      // Wide enough for the whole mask where no class sets the width.
      size={size ?? spec.placeholder.length + 1}
      value={text}
      onChange={(event) => {
        const raw = event.target.value;
        // A deletion reads only the digits: padding there would bring a removed digit back.
        const options = { pad: raw.length >= text.length };
        const next = spec.mask(raw, options);
        const caret = event.target.selectionStart ?? raw.length;
        // Counted on the masked text before the caret, so a padded "5/" puts it after "05".
        caretRef.current = caretAfterDigits(
          next,
          countDigits(spec.mask(raw.slice(0, caret), options)),
        );
        // Before the event reaches the Form, which rechecks the control as it bubbles.
        event.target.setCustomValidity(problemOf(next));
        setText(next);
        setRejection(null);
        const parsed = spec.parse(next);
        if (parsed !== value) onValueChange(parsed);
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") commit();
        onKeyDown?.(event);
      }}
      onBlur={(event) => {
        commit();
        onBlur?.(event);
      }}
    />
  );
  if (rejection === null) return input;
  return (
    <>
      {input}
      <span id={rejectionId} role="alert" className="text-sm text-danger-text">
        {rejection}
      </span>
    </>
  );
}

/**
 * A date typed as dd/mm/aaaa in any browser (the native picker follows the browser's language
 * and shows mm/dd/yyyy in an English one), stored as `YYYY-MM-DD`. Spread a `Field`'s control
 * props on it; impossible dates (30/02) and dates outside `min`/`max` get a pt-BR error.
 */
export function DateField(props: DateTimeFieldProps) {
  return <MaskedField {...props} spec={DATE_TEXT} />;
}

/** A 24-hour time typed as HH:mm in any browser (never AM/PM), stored as `HH:mm`. */
export function TimeField(props: DateTimeFieldProps) {
  return <MaskedField {...props} spec={TIME_TEXT} />;
}
