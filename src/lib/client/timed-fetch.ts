/**
 * Every browser request ends: on a half-open connection (Wi-Fi changing access point, a hung
 * proxy) a bare `fetch` can wait minutes, keeping its button busy and blocking the queue's other
 * actions (reliability audit 2026-12-16, finding 19). The lint forbids the global `fetch` in
 * client code: requests go through `apiFetch` (authenticated API) or `timedFetch` (sign-in,
 * public pages), which abort after the request's `timeout`.
 */

/**
 * How long a request may take. `standard` fits every JSON call. `long` is only for requests
 * whose body or answer is a file or a rendered PDF (uploads, document issuance, downloads).
 */
export type RequestTimeout = "standard" | "long";

export const REQUEST_TIMEOUT_MS: Readonly<Record<RequestTimeout, number>> = {
  standard: 30_000,
  long: 120_000,
};

/** What a screen says when a request was abandoned because the server took too long. */
export const REQUEST_TIMEOUT_MESSAGE =
  "A conexão demorou demais. Verifique a rede e tente novamente.";

/** The request was abandoned after its timeout; the server may or may not have handled it. */
export class RequestTimeoutError extends Error {
  readonly timeoutMs: number;

  constructor(timeoutMs: number) {
    super(`Request abandoned after ${timeoutMs} ms`);
    this.name = "RequestTimeoutError";
    this.timeoutMs = timeoutMs;
  }
}

export interface TimedFetchInit extends Omit<RequestInit, "signal"> {
  readonly signal?: AbortSignal | null;
  /** Defaults to `standard` (30 s). */
  readonly timeout?: RequestTimeout;
}

/**
 * `fetch` that gives up after the request's timeout with a `RequestTimeoutError`. The timeout
 * covers reading the body too (`response.json()` rejects with the same error), so the timer is
 * left to expire on success: aborting a finished request does nothing. An abort of the caller's
 * own `signal` still rejects with that signal's reason.
 */
export async function timedFetch(input: string, init?: TimedFetchInit): Promise<Response> {
  const { timeout = "standard", signal: callerSignal, ...requestInit } = init ?? {};
  const timeoutMs = REQUEST_TIMEOUT_MS[timeout];
  const timeoutController = new AbortController();
  const timeoutError = new RequestTimeoutError(timeoutMs);
  // A timer of the page rather than `AbortSignal.timeout`, so tests drive it with fake timers.
  const timer = setTimeout(() => timeoutController.abort(timeoutError), timeoutMs);
  const signal =
    callerSignal !== undefined && callerSignal !== null
      ? AbortSignal.any([callerSignal, timeoutController.signal])
      : timeoutController.signal;
  try {
    return await fetch(input, { ...requestInit, signal });
  } catch (error) {
    clearTimeout(timer);
    if (timeoutController.signal.aborted && callerSignal?.aborted !== true) {
      throw timeoutError;
    }
    throw error;
  }
}

export function isRequestTimeout(error: unknown): error is RequestTimeoutError {
  return error instanceof RequestTimeoutError;
}

/**
 * The message for a request that failed without an answer: the timeout message when it was
 * abandoned, `connectionMessage` (the screen's own "Erro de conexão…") otherwise.
 */
export function requestFailureMessage(error: unknown, connectionMessage: string): string {
  return isRequestTimeout(error) ? REQUEST_TIMEOUT_MESSAGE : connectionMessage;
}
