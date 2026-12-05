/**
 * Pure checks applied to every mutating API request before its body is buffered.
 */
export const JSON_BODY_LIMIT_BYTES = 1024 * 1024;
export const PUBLIC_BODY_LIMIT_BYTES = 512 * 1024;
export const UPLOAD_BODY_LIMIT_BYTES = 16 * 1024 * 1024;

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export interface RequestRejection {
  readonly status: 403 | 411 | 413;
  readonly code: "CROSS_ORIGIN" | "LENGTH_REQUIRED" | "PAYLOAD_TOO_LARGE";
  readonly message: string;
}

function isCrossOrigin(headers: Headers): boolean {
  const fetchSite = headers.get("sec-fetch-site");
  if (fetchSite !== null) {
    return fetchSite !== "same-origin" && fetchSite !== "none";
  }

  const origin = headers.get("origin");
  if (origin === null) {
    return false;
  }

  const host = headers.get("x-forwarded-host") ?? headers.get("host");
  try {
    return new URL(origin).host !== host;
  } catch {
    return true;
  }
}

export function checkMutationRequest(
  method: string,
  headers: Headers,
  maxBodyBytes: number,
): RequestRejection | null {
  if (SAFE_METHODS.has(method.toUpperCase())) {
    return null;
  }

  if (isCrossOrigin(headers)) {
    return { status: 403, code: "CROSS_ORIGIN", message: "Origem da requisição não permitida." };
  }

  const rawLength = headers.get("content-length");
  if (rawLength === null) {
    return headers.has("transfer-encoding")
      ? { status: 411, code: "LENGTH_REQUIRED", message: "Tamanho da requisição não informado." }
      : null;
  }

  const length = Number(rawLength);
  if (!Number.isFinite(length) || length < 0 || length > maxBodyBytes) {
    return {
      status: 413,
      code: "PAYLOAD_TOO_LARGE",
      message: "A requisição excede o tamanho máximo permitido.",
    };
  }

  return null;
}
