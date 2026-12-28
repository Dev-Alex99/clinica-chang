import { cookies } from "next/headers";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { changeOwnPassword, changePasswordSchema } from "@/lib/auth/password-change-service";
import {
  SESSION_COOKIE_NAME,
  extractRequestClientMetadata,
  resolveSessionContext,
} from "@/lib/auth/session";
import { logger } from "@/lib/logger";
import {
  getRateLimitStore,
  PLATFORM_RATE_LIMIT_SCOPE,
  rateLimitKey,
} from "@/lib/rate-limit/rate-limit-store";

const PASSWORD_ROUTE = "POST /api/auth/password";
const MAX_ATTEMPTS = 5;
const ATTEMPT_WINDOW_MS = 15 * 60_000;

function respond(body: Record<string, unknown>, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const token = (await cookies()).get(SESSION_COOKIE_NAME)?.value ?? "";
    // The forced password change comes before terms acceptance and mandatory MFA enrollment.
    const session = await resolveSessionContext(token, {
      includePendingPasswordChange: true,
      includePendingTermsAcceptance: true,
      includePendingMfaEnrollment: true,
    });
    if (session.kind === "UNAUTHENTICATED") {
      return respond({ error: "Sessão expirada. Entre novamente." }, 401);
    }
    // The password belongs to the account: it can change before a clinic is chosen, with no roles.
    const actor =
      session.kind === "NO_CLINIC"
        ? {
            userId: session.identity.userId,
            roles: [],
            professionalId: null,
            councilType: null,
            councilNumber: null,
          }
        : session.actor;

    const limitKey = rateLimitKey(PLATFORM_RATE_LIMIT_SCOPE, PASSWORD_ROUTE, actor.userId);
    const limit = await getRateLimitStore().consume(limitKey, {
      maxRequests: MAX_ATTEMPTS,
      windowMs: ATTEMPT_WINDOW_MS,
    });
    if (!limit.allowed) {
      return NextResponse.json(
        { error: "Muitas tentativas. Aguarde alguns minutos e tente novamente." },
        {
          status: 429,
          headers: { "Cache-Control": "no-store", "Retry-After": String(limit.retryAfterSeconds) },
        },
      );
    }

    const body: unknown = await request.json().catch(() => null);
    const parsed = changePasswordSchema.safeParse(body);
    if (!parsed.success) {
      return respond({ error: parsed.error.issues[0]?.message ?? "Dados inválidos." }, 422);
    }

    const changed = await changeOwnPassword(
      actor,
      token,
      parsed.data,
      extractRequestClientMetadata(request.headers),
    );

    return changed ? respond({ ok: true }, 200) : respond({ error: "Senha atual incorreta." }, 422);
  } catch (error: unknown) {
    logger.error("Unexpected error during password change", {
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
    return respond({ error: "Erro interno ao alterar a senha." }, 500);
  }
}
