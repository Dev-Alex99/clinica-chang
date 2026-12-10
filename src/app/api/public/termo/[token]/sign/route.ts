import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { ZodError } from "zod";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import {
  ConsentSignatureInvalidError,
  ConsentTermGoneError,
  ConsentTermNotFoundError,
} from "@/lib/consents/consent-service";
import {
  ConsentSignerIdentityError,
  signPublicConsentByToken,
  signPublicConsentSchema,
} from "@/lib/consents/consent-signing";
import { logger } from "@/lib/logger";
import { PUBLIC_RATE_LIMITS, withPublicRateLimit } from "@/lib/rate-limit/public-route";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

interface PublicConsentSignRouteContext {
  readonly params: Promise<{ readonly token: string }>;
}

async function signConsent(
  request: NextRequest,
  context: PublicConsentSignRouteContext,
): Promise<NextResponse> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse(
      { error: { code: "INVALID_JSON", message: "Corpo da requisição inválido." } },
      400,
    );
  }

  try {
    const { token } = await context.params;
    const parsedInput = signPublicConsentSchema.parse(body);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const signed = await signPublicConsentByToken(token, parsedInput, clientMeta);

    return jsonResponse({ data: signed }, 200);
  } catch (error: unknown) {
    if (
      error instanceof ConsentTermNotFoundError ||
      error instanceof ConsentTermGoneError ||
      error instanceof ConsentSignatureInvalidError ||
      error instanceof ConsentSignerIdentityError
    ) {
      return jsonResponse(
        { error: { code: error.code, message: error.userMessagePtBr } },
        error.statusCode,
      );
    }

    if (error instanceof ZodError) {
      return jsonResponse(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "Verifique os dados informados para assinatura.",
            details: error.issues.map((issue) => ({
              path: issue.path.join("."),
              message: issue.message,
            })),
          },
        },
        422,
      );
    }

    logger.error("Unhandled error in public consent sign route", {
      route: "POST /api/public/termo/[token]/sign",
      errorName: error instanceof Error ? error.name : "UnknownError",
    });

    return jsonResponse(
      {
        error: {
          code: "INTERNAL_ERROR",
          message: "Erro interno ao registrar a assinatura do termo.",
        },
      },
      500,
    );
  }
}

export const POST = withPublicRateLimit(PUBLIC_RATE_LIMITS.consentSign, signConsent);
