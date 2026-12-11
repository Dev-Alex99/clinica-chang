"use client";

import { useSyncExternalStore } from "react";

/**
 * The inbox total shared by the navigation badge and the inbox itself, so an action taken in the
 * inbox ("Marcar como revisado") lowers the badge at once, without waiting for its next poll.
 * `null` until the first count arrives (or when the actor has no inbox).
 */
let inboxTotal: number | null = null;
const listeners = new Set<() => void>();

export function publishInboxTotal(total: number | null): void {
  if (total === inboxTotal) {
    return;
  }
  inboxTotal = total;
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function snapshot(): number | null {
  return inboxTotal;
}

export function useInboxTotal(): number | null {
  return useSyncExternalStore(subscribe, snapshot, () => null);
}
