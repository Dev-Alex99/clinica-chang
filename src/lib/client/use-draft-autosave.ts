"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { z } from "zod";
import { subscribeSessionRestored } from "./session-store";
import { useShortcuts } from "./shortcuts/use-shortcuts";
import { registerUnsavedWork } from "./unsaved-changes";

/**
 * `rejected`: the server or validation refused this content. `retry`: transient failure.
 * `conflict`: another tab or device created the record this tab meant to create; no automatic
 * save runs again (each one would be refused the same way) until the page is reloaded, and the
 * text on screen stays for the user to copy.
 * `unavailable`: the server cannot encrypt or decrypt psychology notes (`PSYCHOLOGY_KEY_UNAVAILABLE`);
 * retrying every 30 s cannot fix key configuration, so automatic saves stop until a manual save
 * succeeds or the page is reloaded.
 */
export type PersistOutcome = "saved" | "rejected" | "retry" | "conflict" | "unavailable";
export type SaveTrigger = "manual" | "auto";

const DEBOUNCE_MS = 10_000;
const MAX_UNSAVED_MS = 45_000;
const RETRY_MS = 30_000;

function stopsAutosave(outcome: PersistOutcome): boolean {
  return outcome === "conflict" || outcome === "unavailable";
}

export function outcomeForStatus(status: number): PersistOutcome {
  return status === 401 || status === 408 || status === 429 || status >= 500 ? "retry" : "rejected";
}

/** A first save that found the encounter's record already created elsewhere (ticket 03). */
const recordExistsSchema = z.object({
  error: z.object({ code: z.enum(["CLINICAL_RECORD_EXISTS", "PSYCHOLOGY_RECORD_EXISTS"]) }),
});

/** A save rejected because the psychology encryption key cannot encrypt or decrypt (ticket 07). */
const psychologyKeyUnavailableSchema = z.object({
  error: z.object({ code: z.literal("PSYCHOLOGY_KEY_UNAVAILABLE") }),
});

/** The outcome of a refused save, from its status and its JSON body. */
export function outcomeForFailure(status: number, body: unknown): PersistOutcome {
  if (status === 409 && recordExistsSchema.safeParse(body).success) {
    return "conflict";
  }
  if (status === 503 && psychologyKeyUnavailableSchema.safeParse(body).success) {
    return "unavailable";
  }
  return outcomeForStatus(status);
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
      if (
        trigger === "auto" &&
        failureRef.current !== null &&
        stopsAutosave(failureRef.current.outcome)
      ) {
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
    if (failure !== null && stopsAutosave(failure.outcome)) {
      return;
    }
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
        if (failureRef.current !== null && stopsAutosave(failureRef.current.outcome)) {
          return;
        }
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
      // Text outside the draft is not saved by it.
      canFlush: () => !(optionsRef.current.hasOtherUnsavedText ?? false),
      flush: () => save("auto"),
    });

    function handleBeforeUnload(event: BeforeUnloadEvent): void {
      if (hasUnsaved()) {
        event.preventDefault();
      }
    }

    // Links that leave the page ask through UnsavedWorkLeaveGuard, rendered by the workspace.
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => {
      window.removeEventListener("beforeunload", handleBeforeUnload);
      unregister();
      // Browser back/forward cannot be intercepted, so persist on the way out.
      if (isDirtyNow() && optionsRef.current.canAutosave) {
        void save("auto");
      }
    };
  }, [isDirtyNow, save]);

  useShortcuts("WORKSPACE", {
    saveDraft: (event) => {
      if (!event.repeat && !optionsRef.current.paused) {
        void save("manual", true);
      }
    },
  });

  return { isDirty, isDirtyNow, save, resetBaseline, lastSavedAt, hasAutosaveFailed };
}
