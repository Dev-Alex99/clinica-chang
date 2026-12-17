import {
  CLINIC_ID_HEADER,
  getActiveClinicId,
  isClinicContextError,
  reportClinicContextChanged,
} from "./clinic-context";
import { getSessionEpoch, getSignOutSignal, reportSessionExpired } from "./session-store";
import { timedFetch, type TimedFetchInit } from "./timed-fetch";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * The answer to a request of a session the user is signing out of: it never settles, so no
 * screen shows an error or a re-login dialog in the instant before the login page replaces it.
 */
function leavingPage(): Promise<Response> {
  return new Promise<Response>(() => undefined);
}

/**
 * `fetch` for authenticated same-origin API calls. Mutations carry the tab's clinic in
 * `X-Clinic-Id`; a 401 opens the shared re-login dialog and a 409 for a changed clinic opens
 * the reload prompt. Once the user starts signing out, requests in flight are aborted and new
 * ones are not sent (see `beginSignOut`). Every request ends: after its `timeout` (30 s unless
 * `long`) it rejects with a `RequestTimeoutError` (`timedFetch`).
 */
export async function apiFetch(input: string, init?: TimedFetchInit): Promise<Response> {
  const requestEpoch = getSessionEpoch();
  const method = (init?.method ?? "GET").toUpperCase();
  const clinicId = getActiveClinicId();
  const headers = new Headers(init?.headers);
  if (!SAFE_METHODS.has(method) && clinicId !== null) {
    headers.set(CLINIC_ID_HEADER, clinicId);
  }

  const sessionSignal = getSignOutSignal();
  if (sessionSignal.aborted) {
    return leavingPage();
  }
  const signal =
    init?.signal !== undefined && init.signal !== null
      ? AbortSignal.any([init.signal, sessionSignal])
      : sessionSignal;

  let response: Response;
  try {
    response = await timedFetch(input, { ...init, headers, signal });
  } catch (error) {
    if (sessionSignal.aborted) {
      return leavingPage();
    }
    throw error;
  }
  if (sessionSignal.aborted) {
    return leavingPage();
  }
  if (response.status === 401) {
    reportSessionExpired(requestEpoch);
  }
  if (response.status === 409) {
    const body: unknown = await response
      .clone()
      .json()
      .catch(() => null);
    if (isClinicContextError(body)) {
      reportClinicContextChanged();
    }
  }
  return response;
}
