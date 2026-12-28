import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { getPlatformDb } from "@/db";
import { recordPlatformAuditEvent } from "@/lib/audit/audit-service";
import { loginBodySchema, loginWithPassword } from "@/lib/auth/login-service";
import { LOGIN_SECOND_FACTOR_STEP } from "@/lib/auth/login-step";
import {
  getRememberedDeviceCookieName,
  getRememberedDeviceCookieOptions,
} from "@/lib/auth/remembered-devices/remembered-device-cookie";
import {
  SESSION_COOKIE_NAME,
  extractRequestClientMetadata,
  getSessionCookieOptions,
} from "@/lib/auth/session";
import {
  isDatabaseUnavailable,
  SERVICE_UNAVAILABLE_MESSAGE,
  SERVICE_UNAVAILABLE_RETRY_AFTER_SECONDS,
} from "@/lib/http/database-outage";
import { logger } from "@/lib/logger";
import {
  LOGIN_ACCOUNT_RATE_LIMIT_ROUTE,
  LOGIN_IP_RATE_LIMIT_ROUTE,
} from "@/lib/rate-limit/login-rate-limit-routes";
import {
  getRateLimitStore,
  PLATFORM_RATE_LIMIT_SCOPE,
  rateLimitKey,
} from "@/lib/rate-limit/rate-limit-store";

/**
 * A ceiling for the clinic's shared public IP, not the brute-force guard: a login with
 * MFA is two requests and unlocking the inactivity screen is one more, so a shift start
 * easily passes 12. The real limits are per account (below) and per user for MFA codes.
 */
const LOGIN_RATE_LIMIT_MAX_REQUESTS = 60;
const LOGIN_RATE_LIMIT_WINDOW_MS = 5 * 60_000;

const ACCOUNT_RATE_LIMIT_MAX_REQUESTS = 10;
const ACCOUNT_RATE_LIMIT_WINDOW_MS = 15 * 60_000;

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

export async function POST(request: NextRequest) {
  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Corpo da requisição inválido." },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const parsed = loginBodySchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Informe um e-mail e uma senha válidos." },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const db = getPlatformDb();
  const normalizedIdentifier = (parsed.data.identifier ?? parsed.data.email ?? "")
    .trim()
    .toLowerCase();
  const { ipAddress, userAgent } = extractRequestClientMetadata(request.headers);
  const clientIp = ipAddress ?? "unknown";

  try {
    const rateLimitStore = getRateLimitStore();
    const ipKey = rateLimitKey(PLATFORM_RATE_LIMIT_SCOPE, LOGIN_IP_RATE_LIMIT_ROUTE, clientIp);
    const accountKey = rateLimitKey(
      PLATFORM_RATE_LIMIT_SCOPE,
      LOGIN_ACCOUNT_RATE_LIMIT_ROUTE,
      normalizedIdentifier,
    );
    const rateLimit = await rateLimitStore.consume(ipKey, {
      maxRequests: LOGIN_RATE_LIMIT_MAX_REQUESTS,
      windowMs: LOGIN_RATE_LIMIT_WINDOW_MS,
    });

    const accountLimit =
      rateLimit.allowed && normalizedIdentifier.length > 0
        ? await rateLimitStore.consume(accountKey, {
            maxRequests: ACCOUNT_RATE_LIMIT_MAX_REQUESTS,
            windowMs: ACCOUNT_RATE_LIMIT_WINDOW_MS,
          })
        : null;
    const blocked = !rateLimit.allowed
      ? rateLimit
      : accountLimit?.allowed === false
        ? accountLimit
        : null;

    if (blocked !== null) {
      await recordPlatformAuditEvent(db, {
        actorId: null,
        action: "LOGIN_RATE_LIMITED",
        resourceType: "auth",
        ipAddress,
        userAgent,
        metadata: {
          retryAfterSeconds: blocked.retryAfterSeconds,
        },
      });

      return NextResponse.json(
        {
          error: "Muitas tentativas de acesso. Aguarde alguns minutos e tente novamente.",
        },
        {
          status: 429,
          headers: {
            ...NO_STORE_HEADERS,
            "Retry-After": String(blocked.retryAfterSeconds),
          },
        },
      );
    }

    const outcome = await loginWithPassword(
      {
        identifier: normalizedIdentifier,
        password: parsed.data.password,
        unlockCurrentSession: parsed.data.unlockCurrentSession === true,
        ...(parsed.data.totpCode !== undefined ? { totpCode: parsed.data.totpCode } : {}),
        ...(parsed.data.recoveryCode !== undefined
          ? { recoveryCode: parsed.data.recoveryCode }
          : {}),
        ...(parsed.data.clinicId !== undefined ? { clinicId: parsed.data.clinicId } : {}),
        rememberDevice: parsed.data.rememberDevice === true,
      },
      {
        currentSessionToken: request.cookies.get(SESSION_COOKIE_NAME)?.value ?? "",
        clientMeta: { ipAddress, userAgent },
        rememberedDeviceToken: request.cookies.get(getRememberedDeviceCookieName())?.value ?? "",
      },
    );

    switch (outcome.kind) {
      case "SESSION_EXPIRED":
        return NextResponse.json(
          {
            error: 'Sessão expirada. Clique em "Sair da Conta" para entrar novamente.',
            code: "SESSION_EXPIRED",
          },
          { status: 401, headers: NO_STORE_HEADERS },
        );
      case "INVALID_CREDENTIALS":
        return NextResponse.json(
          { error: "Credenciais inválidas." },
          { status: 401, headers: NO_STORE_HEADERS },
        );
      case "NO_ROLES":
        return NextResponse.json(
          { error: "Usuário sem acesso a nenhuma clínica ativa." },
          { status: 403, headers: NO_STORE_HEADERS },
        );
      case "MFA_REQUIRED":
        // The next step of a normal login, not a failure: 401 is for wrong credentials only.
        return NextResponse.json(LOGIN_SECOND_FACTOR_STEP, {
          status: 200,
          headers: NO_STORE_HEADERS,
        });
      case "MFA_INVALID":
        return NextResponse.json(
          { error: "Código de verificação inválido.", code: "MFA_INVALID" },
          { status: 401, headers: NO_STORE_HEADERS },
        );
      case "MFA_RATE_LIMITED":
        return NextResponse.json(
          {
            error: "Muitas tentativas. Aguarde alguns minutos e tente novamente.",
            code: "MFA_RATE_LIMITED",
          },
          {
            status: 429,
            headers: { ...NO_STORE_HEADERS, "Retry-After": String(outcome.retryAfterSeconds) },
          },
        );
      case "SUCCESS": {
        const response = NextResponse.json(
          {
            actor: outcome.actor,
            clinic:
              outcome.clinic === null
                ? null
                : { id: outcome.clinic.clinicId, displayName: outcome.clinic.displayName },
            /** Several clinics and none chosen: the UI continues at /selecionar-clinica. */
            clinicSelectionRequired: outcome.clinic === null,
            mustChangePassword: outcome.mustChangePassword,
            termsAcceptanceRequired: outcome.termsAcceptanceRequired,
            mfaSetupRequired: outcome.mfaSetupRequired,
          },
          { status: 200, headers: NO_STORE_HEADERS },
        );
        response.cookies.set(
          SESSION_COOKIE_NAME,
          outcome.session.token,
          getSessionCookieOptions(outcome.session.expiresAt),
        );
        if (outcome.rememberedDevice !== null) {
          response.cookies.set(
            getRememberedDeviceCookieName(),
            outcome.rememberedDevice.token,
            getRememberedDeviceCookieOptions(outcome.rememberedDevice.expiresAt),
          );
        }
        return response;
      }
    }
  } catch (error: unknown) {
    if (isDatabaseUnavailable(error)) {
      logger.warn("Database unavailable during login", {
        errorName: error instanceof Error ? error.name : "UnknownError",
      });

      return NextResponse.json(
        { error: SERVICE_UNAVAILABLE_MESSAGE, code: "SERVICE_UNAVAILABLE" },
        {
          status: 503,
          headers: {
            ...NO_STORE_HEADERS,
            "Retry-After": SERVICE_UNAVAILABLE_RETRY_AFTER_SECONDS,
          },
        },
      );
    }

    logger.error("Unexpected error during login", {
      errorName: error instanceof Error ? error.name : "UnknownError",
    });

    return NextResponse.json(
      { error: "Erro interno ao autenticar." },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }
}
