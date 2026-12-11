"use client";

import { useEffect, useState } from "react";
import type { CopyForwardSource } from "@/lib/clinical/copy-forward";
import { apiFetch } from "@/lib/client/api-fetch";
import { copyForwardSourceResponseSchema } from "./api-schemas";

/**
 * The patient's last signed consultation to copy sections from (spec 03, D7), loaded once the
 * draft exists. `null` while loading, without a source, or when the lookup fails: copy-forward
 * is an aid, so a failure only hides the buttons.
 */
export function useCopyForwardSource(
  recordId: string | null,
  enabled: boolean,
): CopyForwardSource | null {
  const [loaded, setLoaded] = useState<{
    readonly recordId: string;
    readonly source: CopyForwardSource | null;
  } | null>(null);

  useEffect(() => {
    if (recordId === null || !enabled) {
      return;
    }
    let isCurrent = true;
    void (async () => {
      try {
        const response = await apiFetch(
          `/api/v1/clinical-records/${encodeURIComponent(recordId)}/copy-forward-source`,
          {
            method: "GET",
            credentials: "same-origin",
            cache: "no-store",
          },
        );
        const json: unknown = await response.json().catch(() => null);
        const parsed = copyForwardSourceResponseSchema.safeParse(json);
        if (isCurrent && response.ok && parsed.success) {
          setLoaded({ recordId, source: parsed.data.data });
        }
      } catch {
        // Non-blocking: the doctor can still write the section.
      }
    })();
    return () => {
      isCurrent = false;
    };
  }, [recordId, enabled]);

  return enabled && loaded !== null && loaded.recordId === recordId ? loaded.source : null;
}
