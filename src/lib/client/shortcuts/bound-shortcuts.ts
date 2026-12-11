"use client";

import { useEffect } from "react";
import { SHORTCUTS } from "./shortcut-map";
import type { ShortcutId } from "./shortcut-map";

/**
 * The shortcuts the current screen binds, so the "Atalhos do teclado" dialog lists only those
 * (backlog 4: the psychology workspace listed the clinical workspace's). Counted per id, since
 * two components may bind the same one.
 */
const boundCounts = new Map<ShortcutId, number>();

function bindShortcutIds(ids: readonly ShortcutId[]): () => void {
  for (const id of ids) {
    boundCounts.set(id, (boundCounts.get(id) ?? 0) + 1);
  }
  return () => {
    for (const id of ids) {
      const remaining = (boundCounts.get(id) ?? 0) - 1;
      if (remaining > 0) {
        boundCounts.set(id, remaining);
      } else {
        boundCounts.delete(id);
      }
    }
  };
}

export function isShortcutBound(id: ShortcutId): boolean {
  return boundCounts.has(id);
}

/** Lists `ids` in the help dialog while the calling component is mounted and `enabled`. */
export function useListedShortcuts(ids: readonly ShortcutId[], enabled = true): void {
  // Keyed by the ids' text, so an inline array does not rebind on every render.
  const key = ids.join(" ");
  useEffect(() => {
    if (!enabled) {
      return;
    }
    const listed = new Set(key.split(" "));
    return bindShortcutIds(
      SHORTCUTS.filter((shortcut) => listed.has(shortcut.id)).map((shortcut) => shortcut.id),
    );
  }, [key, enabled]);
}
