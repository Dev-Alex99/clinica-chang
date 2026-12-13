"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { FormEvent, FormHTMLAttributes, ReactNode, Ref } from "react";
import type { FieldErrors } from "@/lib/client/validation-details";
import { constraintMessage, controlLabel, isValidatable } from "./form-constraints";
import { InlineAlert } from "./inline-alert";

/** Field errors keyed by the control's `name`: a client check or a 422's `details[].path`. */
export type FormErrors = FieldErrors;

interface FormContextValue {
  /** Whether the form was submitted at least once: every Field shows its error from then on. */
  readonly attempted: boolean;
  readonly errorFor: (id: string, name: string | undefined) => string | undefined;
}

const FormContext = createContext<FormContextValue | null>(null);

/** The enclosing `Form`'s errors, for `Field`; null outside a `Form`. */
export function useFormContext(): FormContextValue | null {
  return useContext(FormContext);
}

export interface FormProps extends Omit<
  FormHTMLAttributes<HTMLFormElement>,
  "onSubmit" | "noValidate" | "children" | "style" | "method" | "action"
> {
  /** Errors the caller found (its own checks, or `fieldErrorsFromApiError` on a 422). */
  readonly errors?: FormErrors;
  /**
   * A message about the whole form (the server's answer), shown in the error summary unless
   * `errors` names fields: then those messages say it, and this one would repeat them.
   */
  readonly error?: string | null;
  /**
   * Called only once every control passes its own constraints (`required`, `type="email"`,
   * `minLength`, `min`/`max`…). Await the request inside: when it settles, focus moves to the
   * first field left with an error, or to the summary.
   */
  readonly onSubmit: (event: FormEvent<HTMLFormElement>) => void | Promise<void>;
  readonly ref?: Ref<HTMLFormElement> | undefined;
  readonly children: ReactNode;
}

interface SummaryEntry {
  readonly key: string;
  readonly target: HTMLElement | null;
  readonly label: string | null;
  readonly message: string;
}

const NO_ERRORS: FormErrors = {};
const NO_INVALID: ReadonlyMap<Element, string> = new Map();
const NO_NAMES: ReadonlySet<string> = new Set();

function summaryKey(entries: readonly SummaryEntry[]): string {
  return entries.map((entry) => `${entry.key}\u0000${entry.message}`).join("\u0001");
}

function focusControl(target: HTMLElement): void {
  target.scrollIntoView({ block: "center" });
  target.focus({ preventScroll: true });
}

/**
 * The app's form (spec 06, F01): never the browser's English bubbles (`noValidate`), every
 * error at once next to its field (`Field`) and in a summary at the top, and focus on the first
 * invalid field (scrolled into view) after a failed submit, whether the client or the server
 * (a 422's `details`) found it. A `<form>` outside the kit must say `noValidate` itself
 * (`clinica/form-no-native-validation`).
 *
 * It is always a `method="post"` without an `action` (QA 06/10): sent before React hydrates, the
 * browser's own submission never puts a field (a password, a CPF) in the URL; the page's own
 * address answers that POST by rendering the page again, empty. `clinica/form-method-post` holds
 * a raw `<form>` to the same. A form on a server-rendered page whose fields must not be typed
 * before hydration wraps them in `DisabledUntilHydrated` (`./hydration`); the kit does not, as a
 * wrapper would break its callers' `space-y-*` layouts.
 */
export function Form({
  errors = NO_ERRORS,
  error = null,
  onSubmit,
  onChange,
  ref: externalRef,
  children,
  ...rest
}: FormProps) {
  const formRef = useRef<HTMLFormElement>(null);
  const setFormRef = useCallback(
    (node: HTMLFormElement | null) => {
      formRef.current = node;
      if (typeof externalRef === "function") externalRef(node);
      else if (externalRef !== undefined && externalRef !== null) externalRef.current = node;
    },
    [externalRef],
  );
  const summaryRef = useRef<HTMLDivElement>(null);
  const [attempted, setAttempted] = useState(false);
  // Constraint failures found by the kit, per control; rechecked as the user edits.
  const [invalid, setInvalid] = useState(NO_INVALID);
  // Names whose error from `errors` the user has since edited; reset with each new `errors`.
  const [edited, setEdited] = useState<{
    readonly errors: FormErrors;
    readonly names: ReadonlySet<string>;
  }>({ errors, names: NO_NAMES });
  const [focusRequest, setFocusRequest] = useState(0);
  const [summary, setSummary] = useState<readonly SummaryEntry[]>([]);

  const editedNames = edited.errors === errors ? edited.names : NO_NAMES;
  if (edited.errors !== errors) setEdited({ errors, names: NO_NAMES });

  const callerError = useCallback(
    (name: string | undefined): string | undefined => {
      if (name === undefined || name.length === 0 || editedNames.has(name)) return undefined;
      return errors[name];
    },
    [errors, editedNames],
  );

  // The caller's message is the more specific one ("Informe o nome completo." over "Preencha
  // este campo."), so it wins over the kit's constraint message for the same control.
  const messageOf = useCallback(
    (control: Element): string | undefined =>
      callerError(control.getAttribute("name") ?? undefined) ?? invalid.get(control),
    [invalid, callerError],
  );

  const context: FormContextValue = {
    attempted,
    errorFor(id, name) {
      const fromCaller = callerError(name);
      if (fromCaller !== undefined) return fromCaller;
      for (const [control, message] of invalid) {
        if (control.id === id) return message;
      }
      return undefined;
    },
  };

  // The summary lists the errors in the page's order, so it reads the rendered controls.
  useLayoutEffect(() => {
    const form = formRef.current;
    if (form === null || !attempted) return;
    const entries: SummaryEntry[] = [];
    const seen = new Set<string>();
    for (const control of Array.from(form.elements)) {
      const message = messageOf(control);
      if (message === undefined || !(control instanceof HTMLElement)) continue;
      const key = control.getAttribute("name") || control.id;
      if (seen.has(key)) continue;
      seen.add(key);
      entries.push({ key, target: control, label: controlLabel(control), message });
    }
    for (const name of Object.keys(errors)) {
      const message = callerError(name);
      if (!seen.has(name) && message !== undefined) {
        entries.push({ key: name, target: null, label: null, message });
      }
    }
    setSummary((current) => (summaryKey(current) === summaryKey(entries) ? current : entries));
  }, [attempted, errors, messageOf, callerError]);

  // Only a submit asks for focus (`focusRequest`); later renders (typing, clearing errors) must
  // not move it, so the focus effect reads the latest errors through a ref.
  const messageOfRef = useRef(messageOf);
  useLayoutEffect(() => {
    messageOfRef.current = messageOf;
  });

  useEffect(() => {
    if (focusRequest === 0) return;
    const form = formRef.current;
    if (form === null) return;
    const first = Array.from(form.elements).find(
      (control): control is HTMLElement =>
        control instanceof HTMLElement && messageOfRef.current(control) !== undefined,
    );
    if (first !== undefined) {
      focusControl(first);
    } else if (summaryRef.current !== null) {
      focusControl(summaryRef.current);
    }
  }, [focusRequest]);

  function recheck(target: EventTarget): void {
    if (target instanceof Element && target.hasAttribute("name")) {
      const name = target.getAttribute("name") ?? "";
      if (errors[name] !== undefined && !editedNames.has(name)) {
        setEdited({ errors, names: new Set([...editedNames, name]) });
      }
    }
    if (!attempted || !isValidatable(target)) return;
    const message = constraintMessage(target);
    if (message === invalid.get(target)) return;
    const next = new Map(invalid);
    if (message === undefined) next.delete(target);
    else next.set(target, message);
    setInvalid(next);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const found = new Map<Element, string>();
    for (const control of Array.from(event.currentTarget.elements)) {
      if (!isValidatable(control)) continue;
      const message = constraintMessage(control);
      if (message !== undefined) found.set(control, message);
    }
    setAttempted(true);
    setInvalid(found);
    if (found.size === 0) {
      try {
        await onSubmit(event);
      } finally {
        setFocusRequest((count) => count + 1);
      }
    } else {
      setFocusRequest((count) => count + 1);
    }
  }

  const fieldCount = summary.filter((entry) => entry.target !== null).length;
  // A 422 with `details` names each problem; its generic `message` ("Dados inválidos.", or the
  // first detail again) would only repeat them (QA 08/04).
  const formError =
    error === null || error.length === 0 || Object.keys(errors).length > 0 ? null : error;
  const showSummary = attempted && (summary.length > 0 || formError !== null);

  return (
    <FormContext.Provider value={context}>
      <form
        {...rest}
        ref={setFormRef}
        method="post"
        action={undefined}
        noValidate
        onSubmit={(event) => {
          void handleSubmit(event);
        }}
        // React's `onChange` (not `onInput`): it fires as each control commits its new value, so
        // a recheck never re-renders a controlled <select> back to its old value mid-event.
        onChange={(event) => {
          recheck(event.target);
          onChange?.(event);
        }}
      >
        {showSummary ? (
          <InlineAlert
            tone="error"
            focusRef={summaryRef}
            title={
              fieldCount === 0
                ? undefined
                : `Corrija ${fieldCount} ${fieldCount === 1 ? "campo" : "campos"} para continuar.`
            }
          >
            {formError === null ? null : <p>{formError}</p>}
            {summary.length === 0 ? null : (
              <ul className="mt-1 flex flex-col gap-0.5">
                {summary.map((entry) => (
                  <li key={entry.key}>
                    {entry.target === null || entry.label === null ? (
                      entry.message
                    ) : (
                      <>
                        <a
                          href={`#${entry.target.id}`}
                          className="font-medium underline underline-offset-2"
                          onClick={(event) => {
                            event.preventDefault();
                            if (entry.target !== null) focusControl(entry.target);
                          }}
                        >
                          {entry.label}
                        </a>
                        {": "}
                        {entry.message}
                      </>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </InlineAlert>
        ) : null}
        {children}
      </form>
    </FormContext.Provider>
  );
}
