import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { TERMS_ACCEPTANCE_REQUIRED_MESSAGE } from "@/lib/auth/platform-terms";
import type { AuthActor } from "@/lib/auth/roles";
import { resolveSessionContext, SESSION_COOKIE_NAME } from "@/lib/auth/session";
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

export type MfaRouteCallerResult =
  | { readonly ok: true; readonly actor: AuthActor; readonly token: string }
  | { readonly ok: false; readonly response: NextResponse };

/**
 * Resolves the caller of an MFA self-service route. Sessions that still owe a mandatory
 * enrollment are accepted here, and only here, so the user can complete it. Sessions that still
 * owe Platform Terms acceptance receive 403 `TERMS_ACCEPTANCE_REQUIRED`.
 */
export async function getMfaRouteCaller(): Promise<MfaRouteCallerResult> {
  const token = (await cookies()).get(SESSION_COOKIE_NAME)?.value ?? "";
  const session = await resolveSessionContext(token, { includePendingMfaEnrollment: true });
  if (session.kind === "TERMS_ACCEPTANCE_REQUIRED") {
    return {
      ok: false,
      response: mfaJsonResponse(
        {
          error: {
            code: "TERMS_ACCEPTANCE_REQUIRED",
            message: TERMS_ACCEPTANCE_REQUIRED_MESSAGE,
          },
        },
        403,
      ),
    };
  }
  if (session.kind !== "ACTIVE") {
    return { ok: false, response: mfaUnauthenticatedResponse() };
  }
  return { ok: true, actor: session.actor, token };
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
