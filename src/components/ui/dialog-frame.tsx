"use client";

import { useEffect, useId, useState } from "react";
import type { ReactNode } from "react";
import { ModalDialog } from "@/components/shared/modal-dialog";
import { CloseIcon } from "./icons";

/** `sm` for confirmations, `md` for short forms, `lg` for forms with several sections. */
export type DialogSize = "sm" | "md" | "lg";

export interface DialogFrameProps {
  /** The dialog's h2 and accessible name, in sentence case. */
  readonly title: string;
  /** One line under the title, when the title alone does not say what happens. */
  readonly description?: string | undefined;
  /** Escape, the × button and (when enabled) the backdrop call it; never while `busy`. */
  readonly onClose: () => void;
  readonly busy?: boolean;
  readonly dismissOnBackdrop?: boolean;
  readonly size?: DialogSize;
  /**
   * The footer buttons, secondary first and primary last (it lands on the right). Mark the
   * first field, or the safe action of a destructive confirmation, with `data-autofocus`.
   */
  readonly actions?: ReactNode;
  readonly children: ReactNode;
}

const SIZE_CLASS: Readonly<Record<DialogSize, string>> = {
  sm: "max-w-md",
  md: "max-w-lg",
  lg: "max-w-2xl",
};

/**
 * The frame of every modal: header with an h2 and a named "×", a body that scrolls on its own,
 * and a footer of actions. Built on ModalDialog (native `<dialog>`, discard confirmation).
 */
export function DialogFrame({
  title,
  description,
  onClose,
  busy = false,
  dismissOnBackdrop = false,
  size = "md",
  actions,
  children,
}: DialogFrameProps) {
  const titleId = useId();
  // The element that had focus when the dialog mounted (its opener), captured before the
  // dialog takes focus. Removing an open <dialog> does not run the browser's own focus return.
  const [opener] = useState<Element | null>(() =>
    typeof document === "undefined" ? null : document.activeElement,
  );

  useEffect(
    () => () => {
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    },
    [opener],
  );

  return (
    <ModalDialog
      labelledBy={titleId}
      onClose={onClose}
      busy={busy}
      dismissOnBackdrop={dismissOnBackdrop}
      className={`${SIZE_CLASS[size]} rounded-lg border-neutral-200 p-0`}
    >
      <div className="flex max-h-[calc(92dvh-2px)] flex-col">
        <header className="flex shrink-0 items-start gap-3 border-b border-neutral-200 px-5 py-4">
          <div className="min-w-0 flex-1">
            <h2 id={titleId} className="text-lg font-semibold text-neutral-900">
              {title}
            </h2>
            {description === undefined ? null : (
              <p className="mt-1 text-sm text-neutral-600">{description}</p>
            )}
          </div>
          <button
            type="button"
            aria-label="Fechar"
            data-dialog-dismiss
            disabled={busy}
            onClick={onClose}
            className="-mr-2 -mt-1 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-600 disabled:opacity-60 pointer-coarse:h-11 pointer-coarse:w-11"
          >
            <CloseIcon size="lg" />
          </button>
        </header>
        <div data-dialog-body className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {children}
        </div>
        {actions === undefined ? null : (
          <footer className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-neutral-200 px-5 py-3">
            {actions}
          </footer>
        )}
      </div>
    </ModalDialog>
  );
}
