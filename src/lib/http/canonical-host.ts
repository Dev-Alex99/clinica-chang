import { z } from "zod";

/**
 * Paths served on every host. The container's health check calls `127.0.0.1`, so it must
 * never be sent to the canonical host.
 */
const ANY_HOST_PATHS: ReadonlySet<string> = new Set(["/api/health"]);

const HOSTNAME =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;

const canonicalHostSchema = z.preprocess(
  (value) => (typeof value === "string" && value.trim().length === 0 ? undefined : value),
  z
    .string()
    .trim()
    .toLowerCase()
    .regex(HOSTNAME, "CANONICAL_HOST must be a bare host name, such as app.curadesk.com.br")
    .optional(),
);

/**
 * The single host the platform answers on (`CANONICAL_HOST`), or `null` when unset: then every
 * host is served as is (development, tests).
 */
export function parseCanonicalHost(value: string | undefined): string | null {
  const parsed = canonicalHostSchema.safeParse(value);
  if (!parsed.success) {
    throw new Error("Invalid server environment variable: CANONICAL_HOST");
  }
  return parsed.data ?? null;
}

function hostnameOf(hostHeader: string): string {
  return hostHeader.trim().toLowerCase().replace(/:\d+$/, "");
}

/**
 * Where a request on a non-canonical host must go: the same path and query on
 * `https://<canonicalHost>`. `null` when the request is already on it, has no host, the path is
 * served on any host, or no canonical host is configured. Every other host is redirected, so
 * serving another host (a future landing page on the root domain) means exempting it here.
 */
export function canonicalRedirectUrl(
  canonicalHost: string | null,
  hostHeader: string | null,
  pathname: string,
  search: string,
): string | null {
  if (canonicalHost === null || hostHeader === null || ANY_HOST_PATHS.has(pathname)) {
    return null;
  }
  if (hostnameOf(hostHeader) === canonicalHost) {
    return null;
  }
  return `https://${canonicalHost}${pathname}${search}`;
}
