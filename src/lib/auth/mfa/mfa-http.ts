import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import type { AuthActor } from "@/lib/auth/roles";
import { SESSION_COOKIE_NAME, getSessionActor } from "@/lib/auth/session";
import { logger } from "@/lib/logger";
import { MfaError } from "./mfa-service";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

export function mfaJsonResponse(
  body: Record<string, unknown>,
  status: number,
  headers: Readonly<Record<string, string>> = {},
): NextResponse {
  return NextResponse.json(body, { status, headers: { ...NO_STORE_HEADERS, ...headers } });
}

/**
 * Resolves the caller of an MFA self-service route. Sessions that still owe a mandatory
 * enrollment are accepted here, and only here, so the user can complete it.
 */
export async function getMfaRouteCaller(): Promise<{
  readonly actor: AuthActor;
  readonly token: string;
} | null> {
  const token = (await cookies()).get(SESSION_COOKIE_NAME)?.value ?? "";
  const actor = await getSessionActor(token, { includePendingMfaEnrollment: true });
  return actor === null ? null : { actor, token };
}

export function mfaUnauthenticatedResponse(): NextResponse {
  return mfaJsonResponse({ error: "Sessão expirada. Entre novamente." }, 401);
}

/** `Retry-After` for a rate-limited MFA attempt, empty otherwise. */
export function mfaRetryHeaders(error: MfaError): Readonly<Record<string, string>> {
  return error.code === "MFA_RATE_LIMITED"
    ? { "Retry-After": String(error.retryAfterSeconds) }
    : {};
}

/** Maps domain errors to `{ error, code }`; anything else is logged without details and becomes a 500. */
export function mfaErrorResponse(error: unknown, route: string): NextResponse {
  if (error instanceof MfaError) {
    return mfaJsonResponse(
      { error: error.userMessagePtBr, code: error.code },
      error.status,
      mfaRetryHeaders(error),
    );
  }
  logger.error("Unexpected error in MFA route", {
    route,
    errorName: error instanceof Error ? error.name : "UnknownError",
  });
  return mfaJsonResponse({ error: "Erro interno na verificação em duas etapas." }, 500);
}
