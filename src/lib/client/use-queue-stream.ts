"use client";

import { useEffect, useRef, useState } from "react";
import { isSigningOut, subscribeSessionRestored, subscribeSignOut } from "./session-store";

const STREAM_URL = "/api/v1/encounters/stream";
const QUEUE_EVENTS = [
  "ENCOUNTER_CREATED",
  "ENCOUNTER_UPDATED",
  "ENCOUNTER_REASSIGNED",
  "TRIAGE_RECORDED",
] as const;
const POLL_INTERVAL_MS = 30_000;
const RECONNECT_DELAY_MS = 5_000;
const UNSTABLE_AFTER_MS = 6_000;

/**
 * Live queue updates that cannot fail silently. `onRefresh` receives the raw event
 * data for pushed events and `null` for catch-up refreshes (open, poll, tab focus).
 */
export function useQueueStream(onRefresh: (eventData: string | null) => void): {
  readonly isUnstable: boolean;
} {
  const [isUnstable, setIsUnstable] = useState(false);
  const onRefreshRef = useRef(onRefresh);
  onRefreshRef.current = onRefresh;

  useEffect(() => {
    let source: EventSource | null = null;
    let reconnectTimer: number | null = null;
    let unstableTimer: number | null = null;

    const clearTimer = (timer: number | null): null => {
      if (timer !== null) {
        window.clearTimeout(timer);
      }
      return null;
    };

    const handleEvent = (event: MessageEvent<unknown>): void => {
      onRefreshRef.current(typeof event.data === "string" ? event.data : null);
    };

    const markUnstableSoon = (): void => {
      unstableTimer ??= window.setTimeout(() => {
        setIsUnstable(true);
      }, UNSTABLE_AFTER_MS);
    };

    const connect = (): void => {
      reconnectTimer = clearTimer(reconnectTimer);
      source?.close();
      if (typeof EventSource === "undefined") {
        setIsUnstable(true);
        return;
      }
      const next = new EventSource(STREAM_URL);
      source = next;
      next.onopen = () => {
        unstableTimer = clearTimer(unstableTimer);
        setIsUnstable(false);
        onRefreshRef.current(null);
      };
      next.onerror = () => {
        markUnstableSoon();
        // CONNECTING retries natively; CLOSED (e.g. 401 or 502) never recovers by itself.
        if (next.readyState === EventSource.CLOSED) {
          reconnectTimer ??= window.setTimeout(connect, RECONNECT_DELAY_MS);
        }
      };
      next.onmessage = handleEvent;
      for (const name of QUEUE_EVENTS) {
        next.addEventListener(name, handleEvent);
      }
    };

    const catchUp = (): void => {
      if (source === null || source.readyState === EventSource.CLOSED) {
        connect();
      }
      onRefreshRef.current(null);
    };

    const handleVisibility = (): void => {
      if (document.visibilityState === "visible") {
        catchUp();
      }
    };

    let pollTimer: number | null = null;
    let unsubscribeRestored = (): void => undefined;
    let unsubscribeSignOut = (): void => undefined;

    /** Closes the stream and stops every refresh: on unmount, and when the user signs out. */
    const stop = (): void => {
      if (pollTimer !== null) {
        window.clearInterval(pollTimer);
        pollTimer = null;
      }
      reconnectTimer = clearTimer(reconnectTimer);
      unstableTimer = clearTimer(unstableTimer);
      document.removeEventListener("visibilitychange", handleVisibility);
      unsubscribeRestored();
      unsubscribeSignOut();
      if (source !== null) {
        source.onopen = null;
        source.onerror = null;
        source.close();
      }
    };

    if (isSigningOut()) {
      return undefined;
    }
    connect();
    pollTimer = window.setInterval(catchUp, POLL_INTERVAL_MS);
    document.addEventListener("visibilitychange", handleVisibility);
    unsubscribeRestored = subscribeSessionRestored(catchUp);
    unsubscribeSignOut = subscribeSignOut(stop);

    return stop;
  }, []);

  return { isUnstable };
}
