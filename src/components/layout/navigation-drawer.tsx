"use client";

import { useLayoutEffect, useRef } from "react";
import type { MouseEvent, RefObject } from "react";
import { CloseIcon } from "@/components/ui/icons";
import type { NavGroup } from "./app-navigation";
import { NavigationEntries } from "./navigation-entries";

export const NAVIGATION_DRAWER_ID = "app-navigation-drawer";

export interface NavigationDrawerProps {
  readonly groups: readonly NavGroup[];
  readonly pathname: string;
  readonly clinicName: string;
  readonly onSearch: () => void;
  readonly onClose: () => void;
  /** The Menu button, which gets the focus back when the drawer closes. */
  readonly returnFocusRef: RefObject<HTMLElement | null>;
}

/** A click on the dimmed page beside the sheet, not on the sheet itself. */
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

/**
 * The navigation below 1024 px (spec 05, D3; guide `navigation-drawer`): a modal `<dialog>`
 * mounted while open, sliding in from the left. Escape, the back gesture, a tap beside it, the
 * close button and following a link close it; the focus goes back to the Menu button.
 */
export function NavigationDrawer({
  groups,
  pathname,
  clinicName,
  onSearch,
  onClose,
  returnFocusRef,
}: NavigationDrawerProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (dialog === null) {
      return;
    }
    if (!dialog.open) {
      dialog.showModal();
    }
    dialog.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    const returnTo = returnFocusRef.current;
    return () => {
      dialog.close();
      returnTo?.focus();
    };
  }, [returnFocusRef]);

  const showsGroupNames = groups.length > 1;
  return (
    <dialog
      ref={dialogRef}
      id={NAVIGATION_DRAWER_ID}
      aria-label="Navegação"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          onClose();
        }
      }}
      onClick={(event) => {
        if (isBackdrop(event)) {
          onClose();
        }
      }}
      className="app-drawer flex flex-col overscroll-contain border-r border-neutral-200 bg-white p-0 text-neutral-900 shadow-xl"
    >
      <div className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-neutral-200 pr-2 pl-4">
        <p
          className="min-w-0 truncate text-sm font-semibold text-neutral-900"
          title="Clínica ativa"
        >
          {clinicName}
        </p>
        <button
          type="button"
          data-autofocus
          aria-label="Fechar menu"
          onClick={onClose}
          className="inline-flex h-11 w-11 items-center justify-center rounded-md text-neutral-700 hover:bg-neutral-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-600"
        >
          <CloseIcon size="lg" />
        </button>
      </div>
      <div className="flex-1 overflow-y-auto px-2 py-3">
        {groups.map((group) => (
          <nav key={group.label} aria-label={group.label} className="mb-4 last:mb-0">
            {showsGroupNames && (
              <p
                aria-hidden="true"
                className="px-3 pb-1 text-xs font-semibold tracking-wide text-neutral-600"
              >
                {group.label}
              </p>
            )}
            <ul className="flex flex-col gap-0.5">
              <NavigationEntries
                entries={group.entries}
                pathname={pathname}
                variant="drawer"
                onSearch={() => {
                  onClose();
                  onSearch();
                }}
                onNavigate={onClose}
              />
            </ul>
          </nav>
        ))}
      </div>
    </dialog>
  );
}
