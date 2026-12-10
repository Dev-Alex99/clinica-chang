import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import {
  ConsentTermGoneError,
  ConsentTermNotFoundError,
  getPublicConsentByToken,
} from "@/lib/consents/consent-service";
import { logger } from "@/lib/logger";
import { PUBLIC_RATE_LIMITS, withPublicRateLimit } from "@/lib/rate-limit/public-route";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

interface PublicConsentRouteContext {
  readonly params: Promise<{ readonly token: string }>;
}

async function viewConsent(
  _request: NextRequest,
  context: PublicConsentRouteContext,
): Promise<NextResponse> {
  try {
    const { token } = await context.params;
    const data = await getPublicConsentByToken(token);
    return jsonResponse({ data }, 200);
  } catch (error: unknown) {
    if (
      error instanceof ConsentTermNotFoundError ||
      error instanceof ConsentTermGoneError
    ) {
      return jsonResponse(
        { error: { code: error.code, message: error.userMessagePtBr } },
        error.statusCode,
      );
    }

    logger.error("Unhandled error in public consent GET route", {
      route: "GET /api/public/termo/[token]",
      errorName: error instanceof Error ? error.name : "UnknownError",
    });

    return jsonResponse(
      {
        error: {
          code: "INTERNAL_ERROR",
          message: "Erro interno ao carregar o termo de consentimento.",
        },
      },
      500,
    );
  }
}

export const GET = withPublicRateLimit(PUBLIC_RATE_LIMITS.consentView, viewConsent);
