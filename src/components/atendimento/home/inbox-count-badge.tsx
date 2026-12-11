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
 * Pending-items badge for the "Início" link (spec 03, D6). Refreshes on load, when the tab becomes
 * visible again and every 60 s; the inbox publishes its own total to the same store.
 */
export function InboxCountBadge() {
  const total = useInboxTotal();

  useEffect(() => {
    void refreshInboxTotal();
    const intervalId = window.setInterval(() => {
      void refreshInboxTotal();
    }, INBOX_COUNT_REFRESH_MS);
    const onVisibilityChange = (): void => {
      if (document.visibilityState === "visible") {
        void refreshInboxTotal();
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, []);

  if (total === null || total === 0) {
    return null;
  }
  return (
    <span className="ml-1.5 inline-flex min-w-5 items-center justify-center rounded-full bg-warning-500 px-1.5 text-[11px] font-bold tabular-nums text-white">
      <span aria-hidden="true">{total}</span>
      <span className="sr-only">{total === 1 ? ", 1 pendência" : `, ${total} pendências`}</span>
    </span>
  );
}
