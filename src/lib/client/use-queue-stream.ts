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

/** `live` while the stream is open; `reconnecting` from its first error until it opens again. */
export type QueueStreamState = "connecting" | "live" | "reconnecting";

export interface QueueStreamOptions {
  /** `false` closes the stream and stops refreshing (e.g. a TV that is no longer paired). */
  readonly enabled?: boolean;
}

/**
 * Live queue updates that cannot fail silently: the only place that opens the queue's
 * `EventSource` (lint `no-restricted-syntax`). A stream the server refused (401, a 502 during a
 * deploy) is reopened every 5 s, every open refetches what was missed, and a 30 s poll covers the
 * rest. `onRefresh` receives the raw event data for pushed events and `null` for catch-up
 * refreshes (open, poll, tab focus).
 */
export function useQueueStream(
  onRefresh: (eventData: string | null) => void,
  options: QueueStreamOptions = {},
): {
  readonly isUnstable: boolean;
  readonly connectionState: QueueStreamState;
} {
  const enabled = options.enabled ?? true;
  const [isUnstable, setIsUnstable] = useState(false);
  const [connectionState, setConnectionState] = useState<QueueStreamState>("connecting");
  const onRefreshRef = useRef(onRefresh);
  onRefreshRef.current = onRefresh;

  useEffect(() => {
    if (!enabled) {
      setConnectionState("connecting");
      setIsUnstable(false);
      return undefined;
    }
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
        setConnectionState("live");
        onRefreshRef.current(null);
      };
      next.onerror = () => {
        setConnectionState("reconnecting");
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
  }, [enabled]);

  return { isUnstable, connectionState };
}
