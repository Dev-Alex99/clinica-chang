"use client";

import { useEffect, useRef } from "react";
import { registerUnsavedWork } from "./unsaved-changes";

/**
 * Protects on-screen work that is never persisted automatically (for example a document being
 * written before it is issued). While `hasUnsaved` is true, leaving the page triggers the
 * browser's `beforeunload` prompt, and locking the screen or signing out asks for confirmation
 * because this work cannot be flushed.
 */
export function useUnsavedWorkGuard(hasUnsaved: boolean): void {
  const hasUnsavedRef = useRef(hasUnsaved);
  hasUnsavedRef.current = hasUnsaved;

  useEffect(() => {
    const unregister = registerUnsavedWork({
      hasUnsaved: () => hasUnsavedRef.current,
      canFlush: () => false,
      flush: () => Promise.resolve(false),
    });

    function handleBeforeUnload(event: BeforeUnloadEvent): void {
      if (hasUnsavedRef.current) {
        event.preventDefault();
      }
    }

    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => {
      window.removeEventListener("beforeunload", handleBeforeUnload);
      unregister();
    };
  }, []);
}
