import { getSessionEpoch, reportSessionExpired } from "./session-store";

/** `fetch` for authenticated same-origin API calls; surfaces 401 to the shared re-login dialog. */
export async function apiFetch(input: string, init?: RequestInit): Promise<Response> {
  const requestEpoch = getSessionEpoch();
  const response = await fetch(input, init);
  if (response.status === 401) {
    reportSessionExpired(requestEpoch);
  }
  return response;
}
