"use client";

import { useRef, useState } from "react";
import { apiFetch } from "@/lib/client/api-fetch";
import type { PostDocumentResult } from "./prescription-builder";

/** Posts a document issuance; the caller reads the outcome and the error body. */
export async function postDocument(
  payload: Readonly<Record<string, unknown>>,
  path = "/api/v1/documents",
): Promise<PostDocumentResult> {
  const response = await apiFetch(path, {
    method: "POST",
    timeout: "long",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const json: unknown = await response.json().catch(() => null);
  return response.ok ? { ok: true } : { ok: false, status: response.status, json };
}

export interface DocumentIssuance {
  /** The idempotency key of the document being written: a repeated request replays it (review I1). */
  readonly key: string;
  /** False while an issuance runs: `requestSubmit()` (Ctrl+Enter) ignores a disabled button. */
  tryBegin(): boolean;
  end(): void;
  /** A new key for the next document, once this one was issued. */
  rotate(): void;
}

/** One issuance at a time, set synchronously so a second submit in the same tick is ignored. */
export function useDocumentIssuance(): DocumentIssuance {
  const running = useRef(false);
  const [key, setKey] = useState(() => crypto.randomUUID());
  return {
    key,
    tryBegin() {
      if (running.current) {
        return false;
      }
      running.current = true;
      return true;
    },
    end() {
      running.current = false;
    },
    rotate() {
      setKey(crypto.randomUUID());
    },
  };
}
