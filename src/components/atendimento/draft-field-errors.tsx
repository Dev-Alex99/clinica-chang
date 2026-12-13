"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import { fieldErrorsFromApiError } from "@/lib/client/validation-details";
import type { FieldErrors } from "@/lib/client/validation-details";

const NO_ERRORS: FieldErrors = {};

const DraftFieldErrorsContext = createContext<FieldErrors>(NO_ERRORS);

/** Provides a workspace's draft field errors to the fields drawn outside a `Form`. */
export const DraftFieldErrorsProvider = DraftFieldErrorsContext.Provider;

/** The server's message for the control named `name` in the last refused draft save. */
export function useDraftFieldError(name: string): string | undefined {
  return useContext(DraftFieldErrorsContext)[name];
}

function isControl(
  element: Element,
): element is HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement {
  return (
    element instanceof HTMLInputElement ||
    element instanceof HTMLTextAreaElement ||
    element instanceof HTMLSelectElement
  );
}

interface DraftFieldErrorsOptions {
  /** The control `name` of an API path (`content.sessionEvolution` → `sessionEvolution`). */
  readonly nameOfPath?: (path: string) => string;
  /** Called once the user has edited every field the server refused. */
  readonly onCorrected: () => void;
}

export interface DraftFieldErrors {
  /** Field errors keyed by control `name`, for the workspace's Fields. */
  readonly errors: FieldErrors;
  /** Wraps the workspace's fields: the controls are found here by their `name`. */
  readonly rootRef: RefObject<HTMLDivElement | null>;
  /**
   * Marks the fields a 422's `details` name; `focus` (an explicit save, never an autosave) also
   * moves the focus to the first of them. Any other answer clears the marks.
   */
  readonly report: (body: unknown, focus: boolean) => void;
  readonly clear: () => void;
}

/**
 * The kit's "422 with `details` → mark the field and focus it" for the draft saves of the
 * encounter workspaces, which are not `Form` submits: a manual save (button or Ctrl+S) and the
 * autosave. Each refused control gets the server's message as its custom validity and is checked,
 * so the browser fires the `invalid` event that makes its `Field` show the error; editing it
 * clears both, and the banner with `onCorrected` once none is left.
 */
export function useDraftFieldErrors({
  nameOfPath = (path) => path,
  onCorrected,
}: DraftFieldErrorsOptions): DraftFieldErrors {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [state, setState] = useState<{ readonly errors: FieldErrors; readonly focus: boolean }>({
    errors: NO_ERRORS,
    focus: false,
  });
  const nameOfPathRef = useRef(nameOfPath);
  nameOfPathRef.current = nameOfPath;
  const onCorrectedRef = useRef(onCorrected);
  onCorrectedRef.current = onCorrected;
  const errorsRef = useRef(state.errors);
  errorsRef.current = state.errors;

  const report = useCallback((body: unknown, focus: boolean): void => {
    const errors: Record<string, string> = {};
    for (const [path, message] of Object.entries(fieldErrorsFromApiError(body))) {
      errors[nameOfPathRef.current(path)] ??= message;
    }
    setState({ errors, focus });
  }, []);

  const clear = useCallback((): void => {
    setState((current) =>
      current.errors === NO_ERRORS ? current : { errors: NO_ERRORS, focus: false },
    );
  }, []);

  useEffect(() => {
    const root = rootRef.current;
    if (root === null) return;
    const refused = Array.from(root.querySelectorAll("[name]")).filter(
      (element): element is HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement =>
        isControl(element) && state.errors[element.name] !== undefined,
    );
    for (const control of refused) {
      control.setCustomValidity(state.errors[control.name] ?? "");
      control.checkValidity();
    }
    const [first] = refused;
    if (state.focus && first !== undefined) {
      first.scrollIntoView({ block: "center" });
      first.focus({ preventScroll: true });
    }
  }, [state]);

  useEffect(() => {
    const root = rootRef.current;
    if (root === null) return;
    // Capture phase: runs before the control's own change handlers and a Form's recheck.
    const handleInput = (event: Event): void => {
      const target = event.target;
      if (!(target instanceof Element) || !isControl(target)) return;
      const errors = errorsRef.current;
      if (errors[target.name] === undefined) return;
      target.setCustomValidity("");
      const rest = Object.fromEntries(
        Object.entries(errors).filter(([name]) => name !== target.name),
      );
      const left = Object.keys(rest).length;
      errorsRef.current = left === 0 ? NO_ERRORS : rest;
      setState({ errors: errorsRef.current, focus: false });
      if (left === 0) onCorrectedRef.current();
    };
    root.addEventListener("input", handleInput, true);
    return () => {
      root.removeEventListener("input", handleInput, true);
    };
  }, []);

  return { errors: state.errors, rootRef, report, clear };
}
