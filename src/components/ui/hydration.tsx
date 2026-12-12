"use client";

import { useSyncExternalStore } from "react";
import type { ReactNode } from "react";

function subscribeToNothing(): () => void {
  return () => undefined;
}

/**
 * False in the server's HTML and while React hydrates it, true from then on (and at once for a
 * tree first rendered in the browser, such as a dialog opened later).
 */
export function useHydrated(): boolean {
  return useSyncExternalStore(
    subscribeToNothing,
    () => true,
    () => false,
  );
}

/**
 * Its controls stay disabled until React has hydrated them (QA 06/10). Typed into or sent before,
 * a form would lose what was typed (React does not see it) or post the page natively; disabled,
 * nothing can be typed or sent, and a browser test's `fill`/`click` waits on its own. A
 * `display: contents` fieldset with no role, so it changes neither the layout nor what is read.
 */
export function DisabledUntilHydrated({ children }: { readonly children: ReactNode }) {
  const hydrated = useHydrated();
  return (
    <fieldset disabled={!hydrated} role="none" className="contents">
      {children}
    </fieldset>
  );
}
