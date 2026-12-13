"use client";

import { useRef, useState } from "react";
import type { ReactNode } from "react";
import { useConfirm } from "@/components/ui/use-confirm";
import { useUnsavedWorkGuard } from "@/lib/client/use-unsaved-work-guard";
import type { ConfirmRequest } from "@/components/ui/use-confirm";
import { NativeModal } from "./native-modal";

const DISCARD_REQUEST: ConfirmRequest = {
  title: "Descartar os dados digitados?",
  message: "O que foi preenchido neste formulário será perdido.",
  confirmLabel: "Descartar",
  cancelLabel: "Continuar editando",
  tone: "danger",
};

export interface ModalDialogProps {
  readonly labelledBy: string;
  /** Called on Escape and on a click on the backdrop, never while `busy`. */
  readonly onClose: () => void;
  readonly busy?: boolean;
  /** Width, radius, border color and padding of the panel. */
  readonly className: string;
  readonly children: ReactNode;
}

/** Typing in a search box is not filling a form: closing never asks to discard it. */
function isFormData(target: EventTarget, dialog: HTMLDialogElement): boolean {
  if (!(target instanceof Element) || target.closest("dialog") !== dialog) {
    return false;
  }
  return !(target instanceof HTMLInputElement && target.type === "search");
}

/**
 * Native modal `<dialog>`, mounted only while open. Every dialog closes on Escape and on a click
 * outside it. Once the user types into a field of the form (search boxes do not count), any
 * dismissal (Escape, backdrop or an element marked `data-dialog-dismiss`) asks with the app's
 * confirmation before the data is lost, and leaving the page gets the browser's warning.
 * Mark the preferred initial focus with `data-autofocus`.
 */
export function ModalDialog({
  labelledBy,
  onClose,
  busy = false,
  className,
  children,
}: ModalDialogProps) {
  const isTouchedRef = useRef(false);
  const [isTouched, setIsTouched] = useState(false);
  useUnsavedWorkGuard(isTouched);
  // A dismissal the user already confirmed, replayed on its own element.
  const confirmedDismissRef = useRef<Element | null>(null);
  const { confirm, confirmDialog } = useConfirm();
  // The field typed into last: "Continuar editando" goes back to it.
  const lastEditedRef = useRef<HTMLElement | null>(null);

  /**
   * Asks before discarding. The confirmation gives the focus back to what was focused when it
   * opened, so the focus moves to the field being edited first (not the backdrop's <dialog> or
   * the close button that asked).
   */
  function confirmDiscard(): Promise<boolean> {
    const field = lastEditedRef.current;
    if (field !== null && field.isConnected && document.activeElement !== field) {
      field.focus({ preventScroll: true });
    }
    return confirm(DISCARD_REQUEST);
  }

  function requestClose(): void {
    if (busy) {
      return;
    }
    if (!isTouchedRef.current) {
      onClose();
      return;
    }
    void confirmDiscard().then((confirmed) => {
      if (confirmed) onClose();
    });
  }

  return (
    <NativeModal
      labelledBy={labelledBy}
      onRequestClose={requestClose}
      className={className}
      onInput={(event) => {
        if (isFormData(event.target, event.currentTarget)) {
          isTouchedRef.current = true;
          setIsTouched(true);
          if (event.target instanceof HTMLElement) {
            lastEditedRef.current = event.target;
          }
        }
      }}
      onClickCapture={(event) => {
        const dismiss =
          event.target instanceof Element ? event.target.closest("[data-dialog-dismiss]") : null;
        if (dismiss === null || dismiss.closest("dialog") !== event.currentTarget) {
          return;
        }
        if (confirmedDismissRef.current === dismiss) {
          confirmedDismissRef.current = null;
          return;
        }
        if (!busy && !isTouchedRef.current) {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        if (busy) {
          return;
        }
        void confirmDiscard().then((confirmed) => {
          if (confirmed && dismiss instanceof HTMLElement && dismiss.isConnected) {
            confirmedDismissRef.current = dismiss;
            dismiss.click();
          }
        });
      }}
    >
      {children}
      {confirmDialog}
    </NativeModal>
  );
}
