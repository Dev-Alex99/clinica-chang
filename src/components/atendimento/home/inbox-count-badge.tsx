"use client";

import { useEffect } from "react";
import { z } from "zod";
import { apiFetch } from "@/lib/client/api-fetch";
import { inboxCountSummarySchema } from "@/lib/home/inbox-items";
import { publishInboxTotal, useInboxTotal } from "./inbox-count-store";

export const INBOX_COUNT_REFRESH_MS = 60_000;

const countResponseSchema = z.object({ data: inboxCountSummarySchema });

/** Asks the server for the inbox total; keeps the last known total when the request fails. */
async function refreshInboxTotal(): Promise<void> {
  try {
    const response = await apiFetch("/api/v1/inbox/count", { cache: "no-store" });
    if (response.status === 403) {
      publishInboxTotal(null);
      return;
    }
    if (!response.ok) {
      return;
    }
    const parsed = countResponseSchema.safeParse(await response.json());
    if (parsed.success) {
      publishInboxTotal(parsed.data.data.total);
    }
  } catch {
    // Offline: the badge keeps its last value until the next refresh.
  }
}

/**
 * Pending-items badge for the "Início" link (spec 03, D6). While the tab is visible it refreshes
 * on load, on becoming visible again and every 60 s; a hidden tab asks nothing (spec 05, D3).
 * The count is not an audited read (decision D-D): opening the inbox is. The inbox publishes its
 * own total to the same store.
 */
export function InboxCountBadge() {
  const total = useInboxTotal();

  useEffect(() => {
    let intervalId: number | null = null;
    const stop = (): void => {
      if (intervalId !== null) {
        window.clearInterval(intervalId);
        intervalId = null;
      }
    };
    const start = (): void => {
      stop();
      void refreshInboxTotal();
      intervalId = window.setInterval(() => {
        void refreshInboxTotal();
      }, INBOX_COUNT_REFRESH_MS);
    };
    const onVisibilityChange = (): void => {
      if (document.visibilityState === "visible") {
        start();
      } else {
        stop();
      }
    };
    onVisibilityChange();
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, []);

  if (total === null || total === 0) {
    return null;
  }
  return (
    <span className="ml-1.5 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-warning-500 px-1.5 text-xs font-semibold tabular-nums text-white">
      <span aria-hidden="true">{total}</span>
      <span className="sr-only">{total === 1 ? ", 1 pendência" : `, ${total} pendências`}</span>
    </span>
  );
}
