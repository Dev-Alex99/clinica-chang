"use client";

import { useEffect, useRef } from "react";
import { useListedShortcuts } from "./bound-shortcuts";
import { matchShortcut, SHORTCUTS, shortcutById } from "./shortcut-map";
import type { KeyboardPlatform, ShortcutContext, ShortcutId } from "./shortcut-map";

export type ShortcutHandlers = Partial<Record<ShortcutId, (event: KeyboardEvent) => void>>;

export interface UseShortcutsOptions {
  readonly enabled?: boolean;
  /**
   * The `data-shortcuts-dialog` value of this caller's own dialog: while it is the open one,
   * the shortcuts still fire. Any other open dialog silences them.
   */
  readonly ownDialog?: string;
}

const OPEN_DIALOG_SELECTOR =
  'dialog[open], [role="dialog"]:not(dialog), [role="alertdialog"]:not(dialog)';

export function keyboardPlatform(): KeyboardPlatform {
  return typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.userAgent)
    ? "mac"
    : "other";
}

/** True while the user composes text with an IME: its keys belong to the composition. */
export function isComposingKey(event: Pick<KeyboardEvent, "isComposing" | "keyCode">): boolean {
  return event.isComposing || event.keyCode === 229;
}

function isTextField(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement ||
    (target instanceof HTMLElement && target.isContentEditable)
  );
}

function hasForeignDialogOpen(ownDialog: string | undefined): boolean {
  return Array.from(document.querySelectorAll(OPEN_DIALOG_SELECTOR)).some(
    (dialog) =>
      ownDialog === undefined ||
      (dialog.getAttribute("data-shortcuts-dialog") !== ownDialog &&
        dialog.querySelector(`[data-shortcuts-dialog="${ownDialog}"]`) === null),
  );
}

/**
 * Binds the shortcuts of `context` (and the global ones) that `handlers` names, from the map in
 * `shortcut-map.ts`. Ignores IME composition, keys already handled by a field, text fields for
 * the shortcuts that do not fire there, and every key while another dialog is open.
 */
export function useShortcuts(
  context: ShortcutContext,
  handlers: ShortcutHandlers,
  options: UseShortcutsOptions = {},
): void {
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;
  const { enabled = true, ownDialog } = options;
  useListedShortcuts(
    SHORTCUTS.filter(
      (shortcut) =>
        (shortcut.context === context || shortcut.context === "GLOBAL") &&
        handlers[shortcut.id] !== undefined,
    ).map((shortcut) => shortcut.id),
    enabled,
  );

  useEffect(() => {
    if (!enabled) {
      return;
    }
    const platform = keyboardPlatform();

    function handleKeyDown(event: KeyboardEvent): void {
      if (event.defaultPrevented || isComposingKey(event)) {
        return;
      }
      const id = matchShortcut(event, context, platform);
      const handler = id === null ? undefined : handlersRef.current[id];
      if (id === null || handler === undefined) {
        return;
      }
      if (shortcutById(id)?.inFields === false && isTextField(event.target)) {
        return;
      }
      if (hasForeignDialogOpen(ownDialog)) {
        return;
      }
      event.preventDefault();
      handler(event);
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [context, enabled, ownDialog]);
}
