import {
  CLINIC_ID_HEADER,
  getActiveClinicId,
  isClinicContextError,
  reportClinicContextChanged,
} from "./clinic-context";
import { getSessionEpoch, reportSessionExpired } from "./session-store";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * `fetch` for authenticated same-origin API calls. Mutations carry the tab's clinic in
 * `X-Clinic-Id`; a 401 opens the shared re-login dialog and a 409 for a changed clinic opens
 * the reload prompt.
 */
export async function apiFetch(input: string, init?: RequestInit): Promise<Response> {
  const requestEpoch = getSessionEpoch();
  const method = (init?.method ?? "GET").toUpperCase();
  const clinicId = getActiveClinicId();
  const headers = new Headers(init?.headers);
  if (!SAFE_METHODS.has(method) && clinicId !== null) {
    headers.set(CLINIC_ID_HEADER, clinicId);
  }

  const response = await fetch(input, { ...init, headers });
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
