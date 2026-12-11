"use client";

import { useLayoutEffect, useRef } from "react";
import type { MouseEvent, ReactNode } from "react";

const DISCARD_MESSAGE = "Descartar os dados preenchidos neste formulário?";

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

/**
 * Native modal `<dialog>`, mounted only while open. Once the user types, any dismissal
 * (Escape, backdrop or an element marked `data-dialog-dismiss`) asks for confirmation.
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
  const dialogRef = useRef<HTMLDialogElement>(null);
  const isTouchedRef = useRef(false);
  const pressedBackdropRef = useRef(false);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (dialog === null) {
      return;
    }
    if (!dialog.open) {
      dialog.showModal();
    }
    dialog.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    return () => {
      dialog.close();
    };
  }, []);

  function mayDiscard(): boolean {
    return !busy && (!isTouchedRef.current || window.confirm(DISCARD_MESSAGE));
  }

  function requestClose(): void {
    if (mayDiscard()) {
      onClose();
    }
  }

  function isBackdrop(event: MouseEvent<HTMLDialogElement>): boolean {
    const box = event.currentTarget.getBoundingClientRect();
    return (
      event.target === event.currentTarget &&
      (event.clientX < box.left ||
        event.clientX > box.right ||
        event.clientY < box.top ||
        event.clientY > box.bottom)
    );
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={labelledBy}
      onInput={() => {
        isTouchedRef.current = true;
      }}
      onCancel={(event) => {
        if (event.target !== event.currentTarget) {
          return;
        }
        event.preventDefault();
        requestClose();
      }}
      onClose={(event) => {
        // Browsers may force-close on a repeated Escape; stay open while mounted.
        const dialog = event.currentTarget;
        if (event.target === dialog && dialog.isConnected && !dialog.open) {
          dialog.showModal();
        }
      }}
      onMouseDown={(event) => {
        pressedBackdropRef.current = isBackdrop(event);
      }}
      onClick={(event) => {
        if (dismissOnBackdrop && pressedBackdropRef.current && isBackdrop(event)) {
          requestClose();
        }
      }}
      onClickCapture={(event) => {
        if (
          event.target instanceof Element &&
          event.target.closest("[data-dialog-dismiss]") !== null &&
          !mayDiscard()
        ) {
          event.preventDefault();
          event.stopPropagation();
        }
      }}
      className={`m-auto max-h-[92dvh] w-[calc(100%-1.5rem)] overflow-y-auto border bg-white text-neutral-900 shadow-xl ${className}`}
    >
      {children}
    </dialog>
  );
}
