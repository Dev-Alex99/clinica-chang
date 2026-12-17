import { apiFetch } from "./api-fetch";

/**
 * Signs a draft (`POST /api/v1/{clinical,psychology}-records/:id/sign`) pinned to the version the
 * professional reviewed: the `updatedAt` of the save made just before. If another tab or device
 * saved since, the server answers 409 and nothing is signed (ticket fiabilidad/02).
 */
export function requestSignature(signUrl: string, reviewedUpdatedAt: string): Promise<Response> {
  return apiFetch(signUrl, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ expectedUpdatedAt: reviewedUpdatedAt }),
  });
}
