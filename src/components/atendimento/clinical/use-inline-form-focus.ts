"use client";

import { useEffect, useRef } from "react";
import type { RefObject } from "react";

const FIRST_FIELD =
  "input:not([type='hidden']):not([disabled]), select:not([disabled]), textarea:not([disabled])";

/**
 * Focus for a form opened in place by a toggle button ("+ Alergia", "+ Condição",
 * "+ Medicação"; QA F20): opening it moves the focus to its first field, and closing it (the
 * toggle, "Cancelar", Escape inside the form or a save) gives the focus back to the toggle
 * instead of leaving `<body>`. `close` is what "Cancelar" does; Escape calls it unless a control
 * of the form already used the key (an autocomplete closing its list).
 */
export function useInlineFormFocus(
  open: boolean,
  close: () => void,
): {
  readonly triggerRef: RefObject<HTMLButtonElement | null>;
  readonly formRef: RefObject<HTMLFormElement | null>;
} {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const wasOpenRef = useRef(open);
  const closeRef = useRef(close);
  useEffect(() => {
    closeRef.current = close;
  });

  useEffect(() => {
    const form = formRef.current;
    if (!open || form === null) return;
    const page = form.ownerDocument;
    // On the document, not the form: React handles its own keydowns at the root below it, so a
    // control's handler has already run (and claimed the key with preventDefault) by now.
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (!(event.target instanceof Node) || !form.contains(event.target)) return;
      event.preventDefault();
      closeRef.current();
    };
    page.addEventListener("keydown", onKeyDown);
    return () => {
      page.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  useEffect(() => {
    const wasOpen = wasOpenRef.current;
    wasOpenRef.current = open;
    if (open && !wasOpen) {
      formRef.current?.querySelector<HTMLElement>(FIRST_FIELD)?.focus();
      return;
    }
    if (!open && wasOpen) {
      // Only when the closing took the focus away with the form: never steal it from elsewhere.
      const active = document.activeElement;
      if (active === null || active === document.body) triggerRef.current?.focus();
    }
  }, [open]);

  return { triggerRef, formRef };
}
