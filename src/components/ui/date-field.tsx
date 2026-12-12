"use client";

import { useCallback, useLayoutEffect, useRef, useState } from "react";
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

function MaskedField({
  spec,
  value,
  onValueChange,
  min,
  max,
  ref: externalRef,
  onBlur,
  placeholder,
  size,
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

  // The caller moved the value (another day picked, a form reset): show it, unless the text
  // already stands for it (the caller is only echoing what the user typed).
  if (value !== seenValue) {
    setSeenValue(value);
    if (spec.parse(text) !== value) setText(spec.display(value));
  }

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

  return (
    <input
      {...rest}
      ref={setRef}
      type="text"
      inputMode="numeric"
      placeholder={placeholder ?? spec.placeholder}
      // Wide enough for the whole mask where no class sets the width.
      size={size ?? spec.placeholder.length + 1}
      value={text}
      onChange={(event) => {
        const raw = event.target.value;
        const next = spec.mask(raw);
        const caret = event.target.selectionStart ?? raw.length;
        caretRef.current = caretAfterDigits(next, countDigits(raw.slice(0, caret)));
        // Before the event reaches the Form, which rechecks the control as it bubbles.
        event.target.setCustomValidity(problemOf(next));
        setText(next);
        const parsed = spec.parse(next);
        if (parsed !== value) onValueChange(parsed);
      }}
      onBlur={(event) => {
        // A filter outside a form has nowhere to show the problem: put the last valid value back.
        if (!inForm && problemOf(text).length > 0) setText(spec.display(value));
        onBlur?.(event);
      }}
    />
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
