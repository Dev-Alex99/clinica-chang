"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useTransition } from "react";

/** How long an unattended screen (the TV panel) waits before it tries again by itself. */
export const AUTO_RETRY_DELAY_MS = 10_000;

interface RouteErrorScreenProps {
  readonly reset: () => void;
  readonly title: string;
  readonly message: string;
  /** Retry every `AUTO_RETRY_DELAY_MS` without a click: for screens nobody operates. */
  readonly autoRetry?: boolean;
}

/**
 * The body of every `error.tsx`. `reset()` alone re-renders the segment from the client's copy,
 * which still holds the server error, so a database that came back would stay hidden behind
 * "Algo deu errado". Retrying refreshes the server data first and then resets the boundary.
 */
export function RouteErrorScreen({
  reset,
  title,
  message,
  autoRetry = false,
}: RouteErrorScreenProps) {
  const router = useRouter();
  const [isRetrying, startTransition] = useTransition();

  const retry = useCallback((): void => {
    startTransition(() => {
      router.refresh();
      reset();
    });
  }, [router, reset]);

  useEffect(() => {
    if (!autoRetry) {
      return undefined;
    }
    const timer = window.setTimeout(retry, AUTO_RETRY_DELAY_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [autoRetry, retry]);

  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-3 bg-neutral-50 px-4 text-center">
      <h1 className="text-xl font-bold text-neutral-900">{title}</h1>
      <p className="max-w-md text-sm text-neutral-900/80">{message}</p>
      {autoRetry ? (
        <p className="text-sm text-neutral-900/80" role="status">
          Tentando reconectar automaticamente…
        </p>
      ) : null}
      <button
        type="button"
        onClick={retry}
        disabled={isRetrying}
        className="min-h-10 rounded-lg bg-primary-600 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-60"
      >
        Tentar novamente
      </button>
    </main>
  );
}
