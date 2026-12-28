import { unstable_rethrow } from "next/navigation";
import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { extractPgConstraint } from "@/db/pg-error";
import { logger } from "@/lib/logger";
import { PsychologyCryptoError } from "@/lib/psychology/crypto";
// Installs the pt-BR Zod error map before any route parses a body (qa 06/05).
import "@/lib/validation/zod-pt-br";
import { isDatabaseUnavailable } from "./database-outage";
import { uniqueConflictFor } from "./unique-constraint-conflicts";

/**
 * The one error boundary of the `/api/v1` routes (CODING_STANDARDS §4.4). Every exported route
 * method is `apiHandler(route, handler)`, which the lint rule `clinica/api-route-uses-handler`
 * enforces. Whatever the handler throws becomes a safe pt-BR response:
 *
 * 1. the route's own `mapError`, when it answers (errors with extra fields, a route-specific 23505);
 * 2. a domain error (`code`, `userMessagePtBr` and a 4xx `statusCode`: not found 404, authorization
 *    403, conflicts 409…) answers its own status. Services audit their refusals before throwing;
 * 3. a `ZodError` answers 422 with the field messages, in pt-BR even where the schema gave none
 *    (`src/lib/validation/zod-pt-br.ts`);
 * 4. a PostgreSQL unique violation (23505) answers 409 with the message of its constraint
 *    (`unique-constraint-conflicts.ts`); an unknown constraint answers a generic "already exists" 409
 *    and is logged by name (a constraint name carries no values), so a missing service check shows;
 * 5. a serialization failure, deadlock or lock timeout (40001, 40P01, 55P03) answers 409 "reload
 *    and try again": two writers raced, nothing was saved;
 * 6. a lost database (unreachable, restarting, out of connections) answers 503 "wait and try
 *    again" with `Retry-After` (`database-outage.ts`), logged as a warning;
 * 7. a psychology encryption/decryption failure (`PsychologyCryptoError`) answers 503
 *    `PSYCHOLOGY_KEY_UNAVAILABLE` and is logged as an error with its key id (never plaintext);
 * 8. an out-of-disk-space error (`ENOSPC`, or PostgreSQL `53100`) answers 507 "no storage space on
 *    the server" and is logged as an error without PII;
 * 9. anything else is logged without PII (route, error class, SQLSTATE) and answers 500.
 *
 * Next's control-flow errors (`redirect()`, `notFound()`) are rethrown for Next to handle, and a
 * `mapError` that throws falls back to the defaults.
 */

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

const UNIQUE_VIOLATION = "23505";

/** SQLSTATEs that mean a concurrent writer got in the way; retrying after a reload succeeds or explains. */
const CONFLICT_SQLSTATES = new Set(["40001", "40P01", "55P03"]);

export const CONCURRENT_UPDATE_MESSAGE =
  "Outro usuário alterou este registro. Recarregue e tente novamente.";
export const INTERNAL_ERROR_MESSAGE = "Erro interno ao processar a solicitação.";
export const INSUFFICIENT_STORAGE_MESSAGE =
  "Sem espaço de armazenamento no servidor. Avise a administração.";
export const SERVICE_UNAVAILABLE_MESSAGE =
  "O sistema está temporariamente indisponível. Aguarde alguns segundos e tente novamente.";
export const PSYCHOLOGY_KEY_UNAVAILABLE_MESSAGE =
  "As notas de psicologia estão temporariamente indisponíveis. Avise a administração.";
/** Seconds a client should wait before retrying a 503. */
const RETRY_AFTER_SECONDS = "5";
const DEFAULT_VALIDATION_MESSAGE = "Dados inválidos.";

/** The shape every domain error shares: a stable code, a safe pt-BR message and its HTTP status. */
export interface HttpDomainError {
  readonly code: string;
  readonly userMessagePtBr: string;
  readonly statusCode: number;
}

export interface ApiHandlerOptions {
  /** Route-specific mappings, tried first; `undefined` falls through to the defaults. */
  readonly mapError?: (error: unknown) => Response | undefined;
  /** Fixed message of a 422 for a `ZodError` (default: the first issue's message). */
  readonly validationMessage?: string;
  /**
   * Body shape of the default responses: `envelope` (`{ error: { code, message } }`, the default)
   * or `problem` (RFC 7807 `{ type, title, status, code, detail }`, the encounter routes).
   */
  readonly format?: "envelope" | "problem";
}

/** Whether `error` is a domain error that carries a 4xx status. */
export function isHttpDomainError(error: unknown): error is Error & HttpDomainError {
  return (
    error instanceof Error &&
    "statusCode" in error &&
    typeof error.statusCode === "number" &&
    error.statusCode >= 400 &&
    error.statusCode < 500 &&
    "code" in error &&
    typeof error.code === "string" &&
    "userMessagePtBr" in error &&
    typeof error.userMessagePtBr === "string"
  );
}

const SQLSTATE = /^[0-9A-Z]{5}$/;
const DISK_FULL_SQLSTATE = "53100";

function isOutOfDiskSpace(error: unknown, depth = 0): boolean {
  if (depth > 3 || typeof error !== "object" || error === null) {
    return false;
  }
  if ("code" in error && error.code === "ENOSPC") {
    return true;
  }
  return "cause" in error && isOutOfDiskSpace(error.cause, depth + 1);
}

/**
 * SQLSTATE of the PostgreSQL error behind `error`, thrown directly or wrapped by Drizzle as
 * `cause`. Matched by shape (a server error always carries `severity`), not by class, so a domain
 * error's `code` never reads as one and a second copy of `pg` in a bundle still matches.
 */
function sqlStateOf(error: unknown): string | undefined {
  for (let current: unknown = error, depth = 0; depth < 3; depth += 1) {
    if (typeof current !== "object" || current === null) {
      return undefined;
    }
    if (
      "severity" in current &&
      typeof current.severity === "string" &&
      "code" in current &&
      typeof current.code === "string" &&
      SQLSTATE.test(current.code)
    ) {
      return current.code;
    }
    current = "cause" in current ? current.cause : undefined;
  }
  return undefined;
}

const PROBLEM_TITLES: Readonly<Record<number, string>> = {
  400: "Bad Request",
  401: "Unauthorized",
  403: "Forbidden",
  404: "Not Found",
  409: "Conflict",
  410: "Gone",
  413: "Payload Too Large",
  422: "Unprocessable Entity",
  429: "Too Many Requests",
  500: "Internal Server Error",
  503: "Service Unavailable",
  507: "Insufficient Storage",
};

interface ErrorBody {
  readonly code: string;
  readonly message: string;
  readonly details?: readonly { readonly path: string; readonly message: string }[];
}

function errorResponse(
  format: ApiHandlerOptions["format"],
  status: number,
  body: ErrorBody,
  extraHeaders: Readonly<Record<string, string>> = {},
): NextResponse {
  const headers = { ...NO_STORE_HEADERS, ...extraHeaders };
  if (format === "problem") {
    const problem = {
      type: "about:blank",
      title: PROBLEM_TITLES[status] ?? "Error",
      status,
      code: body.code,
      detail: body.message,
      ...(body.details === undefined ? {} : { errors: body.details }),
    };
    return NextResponse.json(problem, { status, headers });
  }
  return NextResponse.json({ error: body }, { status, headers });
}

/** The default response for an error the route did not map itself. */
function defaultErrorResponse(
  route: string,
  error: unknown,
  options: ApiHandlerOptions,
): NextResponse {
  const { format } = options;
  if (isHttpDomainError(error)) {
    return errorResponse(format, error.statusCode, {
      code: error.code,
      message: error.userMessagePtBr,
    });
  }
  if (error instanceof ZodError) {
    return errorResponse(format, 422, {
      code: "VALIDATION_ERROR",
      message: options.validationMessage ?? error.issues[0]?.message ?? DEFAULT_VALIDATION_MESSAGE,
      details: error.issues.map((issue) => ({
        path: issue.path.join("."),
        message: issue.message,
      })),
    });
  }
  const pgCode = sqlStateOf(error);
  if (pgCode === UNIQUE_VIOLATION) {
    const constraint = extractPgConstraint(error);
    const { conflict, known } = uniqueConflictFor(constraint);
    if (!known) {
      logger.warn("Unmapped unique violation in API route", {
        route,
        pgCode,
        constraint: constraint ?? null,
      });
    }
    return errorResponse(format, 409, { code: conflict.code, message: conflict.message });
  }
  if (pgCode !== undefined && CONFLICT_SQLSTATES.has(pgCode)) {
    return errorResponse(format, 409, {
      code: "CONCURRENT_UPDATE",
      message: CONCURRENT_UPDATE_MESSAGE,
    });
  }
  if (error instanceof PsychologyCryptoError) {
    logger.error("Psychology encryption error in API route", {
      route,
      errorName: error.name,
      cryptoCode: error.code,
      keyId: error.keyId ?? null,
    });
    return errorResponse(format, 503, {
      code: "PSYCHOLOGY_KEY_UNAVAILABLE",
      message: PSYCHOLOGY_KEY_UNAVAILABLE_MESSAGE,
    });
  }
  if (isDatabaseUnavailable(error)) {
    logger.warn("Database unavailable in API route", {
      route,
      errorName: error instanceof Error ? error.name : "UnknownError",
      pgCode: pgCode ?? null,
    });
    return errorResponse(
      format,
      503,
      { code: "SERVICE_UNAVAILABLE", message: SERVICE_UNAVAILABLE_MESSAGE },
      { "Retry-After": RETRY_AFTER_SECONDS },
    );
  }
  if (isOutOfDiskSpace(error) || pgCode === DISK_FULL_SQLSTATE) {
    logger.error("Insufficient storage space in API route", {
      route,
      errorName: error instanceof Error ? error.name : "UnknownError",
      pgCode: pgCode ?? null,
    });
    return errorResponse(format, 507, {
      code: "INSUFFICIENT_STORAGE",
      message: INSUFFICIENT_STORAGE_MESSAGE,
    });
  }
  // Only the route, the error's class and its SQLSTATE: messages and details can carry patient data.
  logger.error("Unhandled error in API route", {
    route,
    errorName: error instanceof Error ? error.name : "UnknownError",
    pgCode: pgCode ?? null,
  });
  return errorResponse(format, 500, { code: "INTERNAL_ERROR", message: INTERNAL_ERROR_MESSAGE });
}

/**
 * Wraps a route method so that every error it throws gets a safe response (see the module comment).
 * `route` names it in logs: `"PATCH /api/v1/admin/rooms/[id]"`.
 */
export function apiHandler<Args extends unknown[]>(
  route: string,
  handler: (...args: Args) => Promise<Response>,
  options: ApiHandlerOptions = {},
): (...args: Args) => Promise<Response> {
  return async (...args) => {
    try {
      return await handler(...args);
    } catch (error: unknown) {
      unstable_rethrow(error);
      return (
        routeErrorResponse(route, error, options) ?? defaultErrorResponse(route, error, options)
      );
    }
  };
}

/** The route's own `mapError` answer; a mapping that throws is logged and treated as no answer. */
function routeErrorResponse(
  route: string,
  error: unknown,
  options: ApiHandlerOptions,
): Response | undefined {
  try {
    return options.mapError?.(error);
  } catch (mappingError: unknown) {
    logger.error("Route error mapping failed in API route", {
      route,
      errorName: mappingError instanceof Error ? mappingError.name : "UnknownError",
    });
    return undefined;
  }
}
