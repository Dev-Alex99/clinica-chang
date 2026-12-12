"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { FormEventHandler, MouseEvent, MouseEventHandler, ReactNode } from "react";

export interface NativeModalProps {
  readonly labelledBy: string;
  /** Escape and (when enabled) a click on the backdrop ask to close; the owner decides. */
  readonly onRequestClose: () => void;
  readonly dismissOnBackdrop?: boolean;
  readonly className: string;
  readonly onInput?: FormEventHandler<HTMLDialogElement>;
  readonly onClickCapture?: MouseEventHandler<HTMLDialogElement>;
  readonly children: ReactNode;
}

/**
 * The native modal `<dialog>` under every dialog of the app, mounted only while open: it opens
 * with `showModal()`, focuses the element marked `data-autofocus`, turns Escape and the backdrop
 * into close requests, and gives the focus back to the element that opened it when it unmounts
 * (removing an open `<dialog>` does not run the browser's own focus return).
 */
export function NativeModal({
  labelledBy,
  onRequestClose,
  dismissOnBackdrop = false,
  className,
  onInput,
  onClickCapture,
  children,
}: NativeModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const pressedBackdropRef = useRef(false);
  // Captured during the first render, before the dialog takes the focus.
  const [opener] = useState<Element | null>(() =>
    typeof document === "undefined" ? null : document.activeElement,
  );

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

  useEffect(
    () => () => {
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    },
    [opener],
  );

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
      onInput={onInput}
      onClickCapture={onClickCapture}
      onCancel={(event) => {
        if (event.target !== event.currentTarget) {
          return;
        }
        event.preventDefault();
        onRequestClose();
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
          onRequestClose();
        }
      }}
      className={`m-auto max-h-[92dvh] w-[calc(100%-1.5rem)] overflow-y-auto border bg-white text-neutral-900 shadow-xl ${className}`}
    >
      {children}
    </dialog>
  );
}
