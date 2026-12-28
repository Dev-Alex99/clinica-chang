/**
 * Errors that mean PostgreSQL could not be reached or dropped the connection: the database is
 * restarting, its server is down, or every connection is taken. A request that fails this way did
 * nothing the user can fix; the screen should say "wait and try again" (503), not "internal error".
 *
 * `pg` and `pg-pool` raise most of these as plain `Error`s without a SQLSTATE, so they are matched
 * by the system error code or by the driver's fixed message. Drizzle wraps them as `cause`.
 */

/** Message shown to the user on every 503 database-outage response (pt-BR). */
export const SERVICE_UNAVAILABLE_MESSAGE =
  "O sistema está temporariamente indisponível. Aguarde alguns segundos e tente novamente.";

/** Seconds a client should wait before retrying a 503 database-outage response. */
export const SERVICE_UNAVAILABLE_RETRY_AFTER_SECONDS = "5";

/** SQLSTATE class 08 (connection exception) plus shutdown, startup and "too many clients". */
const OUTAGE_SQLSTATES = new Set(["57P01", "57P02", "57P03", "53300"]);

const OUTAGE_SYSTEM_CODES = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "ETIMEDOUT",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "ENOTFOUND",
  "EAI_AGAIN",
  "EPIPE",
]);

/** The fixed messages of `pg-pool` (connect timeout) and `pg` (socket lost). */
const OUTAGE_MESSAGES = [
  "timeout exceeded when trying to connect",
  "Connection terminated due to connection timeout",
  "Connection terminated unexpectedly",
  "Connection terminated",
] as const;

function isOutageItself(error: object): boolean {
  if ("code" in error && typeof error.code === "string") {
    if (OUTAGE_SYSTEM_CODES.has(error.code)) {
      return true;
    }
    // A server error always carries `severity`, so a domain error's `code` never matches here.
    const isServerError = "severity" in error;
    if (isServerError && (OUTAGE_SQLSTATES.has(error.code) || error.code.startsWith("08"))) {
      return true;
    }
  }
  return error instanceof Error && OUTAGE_MESSAGES.some((message) => error.message === message);
}

/** Whether `error`, or what it wraps (`cause`, an `AggregateError`'s errors), is a lost database. */
export function isDatabaseUnavailable(error: unknown, depth = 0): boolean {
  if (depth > 3 || typeof error !== "object" || error === null) {
    return false;
  }
  if (isOutageItself(error)) {
    return true;
  }
  if (
    error instanceof AggregateError &&
    error.errors.some((inner) => isDatabaseUnavailable(inner, depth + 1))
  ) {
    return true;
  }
  return "cause" in error && isDatabaseUnavailable(error.cause, depth + 1);
}
