import { flushUnsavedWork } from "./unsaved-changes";
import { timedFetch } from "./timed-fetch";

const ACTIVITY_KEY = "cc:last-activity";
const CHANNEL_NAME = "cc:screen-lock";
const FLUSH_TIMEOUT_MS = 3_000;
const LOCK_ATTEMPTS = 3;
const RETRY_DELAY_MS = 2_000;

export type ScreenLockMessage = "locked" | "unlocked";

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

/** Saves pending drafts (bounded wait), then locks the session on the server. */
export async function lockServerSession(): Promise<void> {
  await Promise.race([flushUnsavedWork().catch(() => false), delay(FLUSH_TIMEOUT_MS)]);
  for (let attempt = 1; attempt <= LOCK_ATTEMPTS; attempt += 1) {
    try {
      const response = await timedFetch("/api/auth/lock", {
        method: "POST",
        credentials: "same-origin",
      });
      // 401: the session is already locked or gone.
      if (response.ok || response.status === 401) {
        return;
      }
    } catch {
      // Network failure: retry below. The screen stays locked meanwhile.
    }
    await delay(RETRY_DELAY_MS);
  }
}

/** The session cookie is shared by all tabs, so idleness and locking must be too. */
export function recordSharedActivity(timestamp: number): void {
  try {
    window.localStorage.setItem(ACTIVITY_KEY, String(timestamp));
  } catch {
    // Storage unavailable: each tab tracks only its own activity.
  }
}

export function readSharedActivity(): number {
  try {
    const value = Number(window.localStorage.getItem(ACTIVITY_KEY));
    return Number.isFinite(value) ? value : 0;
  } catch {
    return 0;
  }
}

export function openScreenLockChannel(onMessage: (message: ScreenLockMessage) => void): {
  readonly post: (message: ScreenLockMessage) => void;
  readonly close: () => void;
} {
  if (typeof BroadcastChannel === "undefined") {
    return { post: () => {}, close: () => {} };
  }
  const channel = new BroadcastChannel(CHANNEL_NAME);
  channel.onmessage = (event: MessageEvent<unknown>) => {
    if (event.data === "locked" || event.data === "unlocked") {
      onMessage(event.data);
    }
  };
  return {
    post: (message) => {
      channel.postMessage(message);
    },
    close: () => {
      channel.close();
    },
  };
}
