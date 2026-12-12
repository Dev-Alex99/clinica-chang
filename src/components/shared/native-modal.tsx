"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { FormEventHandler, MouseEvent, MouseEventHandler, ReactNode } from "react";
import { planFocusReturn, returnFocus } from "./focus-return";

export interface NativeModalProps {
  readonly labelledBy: string;
  /** Escape and a click on the backdrop ask to close; the owner decides. */
  readonly onRequestClose: () => void;
  readonly className: string;
  readonly onInput?: FormEventHandler<HTMLDialogElement>;
  readonly onClickCapture?: MouseEventHandler<HTMLDialogElement>;
  readonly children: ReactNode;
}

/**
 * The native modal `<dialog>` under every dialog of the app, mounted only while open: it opens
 * with `showModal()`, focuses the element marked `data-autofocus`, turns Escape and the backdrop
 * into close requests (one rule for every dialog: the owner decides, so a form with typed data
 * asks before it is discarded), and gives the focus back when it unmounts (removing an open
 * `<dialog>` does not run the browser's own focus return): to the element that opened it or,
 * if that one is gone, to its nearest `data-focus-return` container or `<main>`.
 */
export function NativeModal({
  labelledBy,
  onRequestClose,
  className,
  onInput,
  onClickCapture,
  children,
}: NativeModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const pressedBackdropRef = useRef(false);
  // Captured during the first render, before the dialog takes the focus.
  const [focusPlan] = useState(() =>
    planFocusReturn(typeof document === "undefined" ? null : document.activeElement),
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
      returnFocus(focusPlan);
    },
    [focusPlan],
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
        if (pressedBackdropRef.current && isBackdrop(event)) {
          onRequestClose();
        }
      }}
      className={`m-auto max-h-[92dvh] w-[calc(100%-1.5rem)] overflow-y-auto border bg-white text-neutral-900 shadow-xl ${className}`}
    >
      {children}
    </dialog>
  );
}
