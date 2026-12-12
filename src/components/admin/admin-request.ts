"use client";

import { useCallback, useEffect, useState } from "react";
import type { z } from "zod";
import { apiFetch } from "@/lib/client/api-fetch";
import { fieldErrorsFromApiError } from "@/lib/client/validation-details";
import type { FieldErrors } from "@/lib/client/validation-details";
import { extractApiErrorMessage } from "./admin-api-errors";

export type AdminResult<T> =
  | { readonly ok: true; readonly data: T }
  | {
      readonly ok: false;
      readonly status: number;
      readonly message: string;
      /** A 422's per-field messages, keyed by the API path (the control's `name`). */
      readonly fieldErrors: FieldErrors;
    };

type Schema<T> = z.ZodType<T, z.ZodTypeDef, unknown>;

const NETWORK_ERROR = "Não foi possível falar com o servidor. Verifique a conexão e tente de novo.";

/**
 * One admin API call: the parsed body on success, otherwise the server's pt-BR message (or
 * `fallback`) with the status. A network failure is status 0. Never throws.
 */
export async function adminRequest<T>(
  url: string,
  schema: Schema<T>,
  fallback: string,
  init: { readonly method?: string; readonly body?: unknown; readonly signal?: AbortSignal } = {},
): Promise<AdminResult<T>> {
  try {
    const response = await apiFetch(url, {
      method: init.method ?? "GET",
      credentials: "same-origin",
      cache: "no-store",
      signal: init.signal ?? null,
      ...(init.body === undefined
        ? {}
        : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(init.body) }),
    });
    const json: unknown = await response.json();
    if (!response.ok) {
      return {
        ok: false,
        status: response.status,
        message: extractApiErrorMessage(json, fallback),
        fieldErrors: fieldErrorsFromApiError(json),
      };
    }
    const parsed = schema.safeParse(json);
    return parsed.success
      ? { ok: true, data: parsed.data }
      : { ok: false, status: response.status, message: fallback, fieldErrors: {} };
  } catch (error: unknown) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    return { ok: false, status: 0, message: NETWORK_ERROR, fieldErrors: {} };
  }
}

export interface AdminQuery<T> {
  readonly data: T | null;
  readonly error: string | null;
  readonly isLoading: boolean;
  readonly reload: () => void;
  /** Applies a mutation's answer locally, without another round trip. */
  readonly update: (change: (current: T) => T) => void;
}

/** Loads `url` on mount and whenever it changes; a newer load cancels the older one. */
export function useAdminQuery<T>(url: string, schema: Schema<T>, fallback: string): AdminQuery<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [generation, setGeneration] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setIsLoading(true);
    setError(null);
    adminRequest(url, schema, fallback, { signal: controller.signal }).then(
      (result) => {
        if (result.ok) setData(result.data);
        else setError(result.message);
        setIsLoading(false);
      },
      () => {
        // Aborted: a newer load owns the state now.
      },
    );
    return () => {
      controller.abort();
    };
  }, [url, schema, fallback, generation]);

  const reload = useCallback(() => {
    setGeneration((value) => value + 1);
  }, []);

  const update = useCallback((change: (current: T) => T) => {
    setData((current) => (current === null ? null : change(current)));
  }, []);

  return { data, error, isLoading, reload, update };
}
