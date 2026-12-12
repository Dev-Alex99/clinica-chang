"use client";

import { useRef } from "react";
import type { ReactNode } from "react";
import { useConfirm } from "@/components/ui/use-confirm";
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
  /** Called on Escape, backdrop click (when enabled) and never while `busy`. */
  readonly onClose: () => void;
  readonly busy?: boolean;
  readonly dismissOnBackdrop?: boolean;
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
 * Native modal `<dialog>`, mounted only while open. Once the user types into a field of the
 * form (search boxes do not count), any dismissal (Escape, backdrop or an element marked
 * `data-dialog-dismiss`) asks with the app's confirmation before the data is lost.
 * Mark the preferred initial focus with `data-autofocus`.
 */
export function ModalDialog({
  labelledBy,
  onClose,
  busy = false,
  dismissOnBackdrop = false,
  className,
  children,
}: ModalDialogProps) {
  const isTouchedRef = useRef(false);
  // A dismissal the user already confirmed, replayed on its own element.
  const confirmedDismissRef = useRef<Element | null>(null);
  const { confirm, confirmDialog } = useConfirm();

  function requestClose(): void {
    if (busy) {
      return;
    }
    if (!isTouchedRef.current) {
      onClose();
      return;
    }
    void confirm(DISCARD_REQUEST).then((confirmed) => {
      if (confirmed) onClose();
    });
  }

  return (
    <NativeModal
      labelledBy={labelledBy}
      onRequestClose={requestClose}
      dismissOnBackdrop={dismissOnBackdrop}
      className={className}
      onInput={(event) => {
        if (isFormData(event.target, event.currentTarget)) {
          isTouchedRef.current = true;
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
        void confirm(DISCARD_REQUEST).then((confirmed) => {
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
