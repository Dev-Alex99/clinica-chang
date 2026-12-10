"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { subscribeSessionRestored } from "./session-store";
import { hasUnsavedWork, registerUnsavedWork } from "./unsaved-changes";

/** `rejected`: the server or validation refused this content. `retry`: transient failure. */
export type PersistOutcome = "saved" | "rejected" | "retry";
export type SaveTrigger = "manual" | "auto";

const DEBOUNCE_MS = 10_000;
const MAX_UNSAVED_MS = 45_000;
const RETRY_MS = 30_000;
const LEAVE_MESSAGE = "Há alterações ainda não salvas. Sair desta página mesmo assim?";

export function outcomeForStatus(status: number): PersistOutcome {
  return status === 401 || status === 408 || status === 429 || status >= 500
    ? "retry"
    : "rejected";
}

interface DraftAutosaveOptions {
  /** Serialized form content; compared against the last persisted serialization. */
  readonly snapshot: string;
  /** The draft is loaded and still editable. */
  readonly enabled: boolean;
  /** Temporarily suspends automatic saves (for example while signing). */
  readonly paused: boolean;
  /** Required fields are filled, so an automatic save will not just fail validation. */
  readonly canAutosave: boolean;
  /** Unsaved text that is not part of the draft; only protected by the leave guard. */
  readonly hasOtherUnsavedText?: boolean;
  /** Persists the content that matches the current `snapshot`. Must never sign. */
  readonly persist: (trigger: SaveTrigger) => Promise<PersistOutcome>;
}

export function useDraftAutosave(options: DraftAutosaveOptions) {
  const { snapshot, enabled, paused, canAutosave } = options;
  const [baseline, setBaseline] = useState(snapshot);
  const [lastSavedAt, setLastSavedAt] = useState<Date | null>(null);
  const [hasAutosaveFailed, setHasAutosaveFailed] = useState(false);
  const [retryTick, setRetryTick] = useState(0);

  const optionsRef = useRef(options);
  optionsRef.current = options;
  const baselineRef = useRef(baseline);
  const inFlightRef = useRef<Promise<boolean> | null>(null);
  const failureRef = useRef<{ snapshot: string; outcome: PersistOutcome } | null>(null);
  const dirtySinceRef = useRef<number | null>(null);

  const isDirty = enabled && snapshot !== baseline;

  const resetBaseline = useCallback((nextSnapshot: string): void => {
    baselineRef.current = nextSnapshot;
    failureRef.current = null;
    dirtySinceRef.current = null;
    setHasAutosaveFailed(false);
    setBaseline(nextSnapshot);
  }, []);

  const isDirtyNow = useCallback(
    (): boolean =>
      optionsRef.current.enabled && optionsRef.current.snapshot !== baselineRef.current,
    [],
  );

  /** Resolves `true` when the content present at call time is persisted. */
  const save = useCallback(
    async (trigger: SaveTrigger, force = false): Promise<boolean> => {
      while (inFlightRef.current !== null) {
        await inFlightRef.current;
      }
      if (!optionsRef.current.enabled) {
        return false;
      }
      const sent = optionsRef.current.snapshot;
      if (!force && sent === baselineRef.current) {
        return true;
      }
      const attempt = optionsRef.current
        .persist(trigger)
        .then((outcome) => {
          if (outcome === "saved") {
            resetBaseline(sent);
            setLastSavedAt(new Date());
            return true;
          }
          failureRef.current = { snapshot: sent, outcome };
          setHasAutosaveFailed(true);
          return false;
        })
        .finally(() => {
          inFlightRef.current = null;
          setRetryTick((tick) => tick + 1);
        });
      inFlightRef.current = attempt;
      return attempt;
    },
    [resetBaseline],
  );

  useEffect(() => {
    if (!isDirty) {
      dirtySinceRef.current = null;
      return;
    }
    dirtySinceRef.current ??= Date.now();
    if (paused || !canAutosave || inFlightRef.current !== null) {
      return;
    }
    const failure = failureRef.current;
    if (failure !== null && failure.outcome === "rejected" && failure.snapshot === snapshot) {
      return;
    }
    let delay = DEBOUNCE_MS;
    if (failure === null) {
      delay = Math.max(0, Math.min(delay, dirtySinceRef.current + MAX_UNSAVED_MS - Date.now()));
    } else if (failure.outcome === "retry") {
      delay = RETRY_MS;
    }
    const timer = window.setTimeout(() => {
      void save("auto");
    }, delay);
    return () => {
      window.clearTimeout(timer);
    };
  }, [snapshot, isDirty, paused, canAutosave, retryTick, save]);

  useEffect(
    () =>
      subscribeSessionRestored(() => {
        failureRef.current = null;
        setRetryTick((tick) => tick + 1);
      }),
    [],
  );

  useEffect(() => {
    const hasUnsaved = (): boolean =>
      isDirtyNow() || (optionsRef.current.hasOtherUnsavedText ?? false);

    const unregister = registerUnsavedWork({
      hasUnsaved,
      flush: () => save("auto"),
    });

    function handleBeforeUnload(event: BeforeUnloadEvent): void {
      if (hasUnsaved()) {
        event.preventDefault();
      }
    }

    // Capture on `window` so it runs before the router's own link handler.
    function handleLinkClick(event: MouseEvent): void {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey) {
        return;
      }
      const anchor = event.target instanceof Element ? event.target.closest("a[href]") : null;
      if (
        !(anchor instanceof HTMLAnchorElement) ||
        anchor.target === "_blank" ||
        anchor.hasAttribute("download") ||
        anchor.origin !== window.location.origin ||
        anchor.pathname === window.location.pathname ||
        // Any registered work on the page, e.g. a document not yet issued, not just this draft.
        !hasUnsavedWork()
      ) {
        return;
      }
      if (!window.confirm(LEAVE_MESSAGE)) {
        event.preventDefault();
        event.stopPropagation();
      }
    }

    function handleKeyDown(event: KeyboardEvent): void {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "s") {
        event.preventDefault();
        if (!event.repeat && !optionsRef.current.paused) {
          void save("manual", true);
        }
      }
    }

    window.addEventListener("beforeunload", handleBeforeUnload);
    window.addEventListener("click", handleLinkClick, true);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("beforeunload", handleBeforeUnload);
      window.removeEventListener("click", handleLinkClick, true);
      window.removeEventListener("keydown", handleKeyDown);
      unregister();
      // Browser back/forward cannot be intercepted, so persist on the way out.
      if (isDirtyNow() && optionsRef.current.canAutosave) {
        void save("auto");
      }
    };
  }, [isDirtyNow, save]);

  return { isDirty, isDirtyNow, save, resetBaseline, lastSavedAt, hasAutosaveFailed };
}
