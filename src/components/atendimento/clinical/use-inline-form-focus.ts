"use client";

import { useEffect, useRef } from "react";
import type { RefObject } from "react";

const FIRST_FIELD =
  "input:not([type='hidden']):not([disabled]), select:not([disabled]), textarea:not([disabled])";

/**
 * Focus for a form opened in place by a toggle button ("+ Alergia", "+ Condição",
 * "+ Medicação"; QA F20): opening it moves the focus to its first field, and closing it (the
 * toggle, "Cancelar" or a save) gives the focus back to the toggle instead of leaving `<body>`.
 */
export function useInlineFormFocus(open: boolean): {
  readonly triggerRef: RefObject<HTMLButtonElement | null>;
  readonly formRef: RefObject<HTMLFormElement | null>;
} {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const wasOpenRef = useRef(open);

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
