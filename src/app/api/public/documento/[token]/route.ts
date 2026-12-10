import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import {
  DocumentShareGoneError,
  getPublicDocumentShareMeta,
} from "@/lib/documents/share-service";
import { logger } from "@/lib/logger";
import { PUBLIC_RATE_LIMITS, withPublicRateLimit } from "@/lib/rate-limit/public-route";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

interface PublicDocumentMetaRouteContext {
  readonly params: Promise<{ readonly token: string }>;
}

async function viewDocumentShare(
  _request: NextRequest,
  context: PublicDocumentMetaRouteContext,
): Promise<NextResponse> {
  try {
    const { token } = await context.params;
    const meta = await getPublicDocumentShareMeta(token);
    return jsonResponse({ data: meta }, 200);
  } catch (error: unknown) {
    if (error instanceof DocumentShareGoneError) {
      return jsonResponse(
        { error: { code: error.code, message: error.userMessagePtBr } },
        error.statusCode,
      );
    }

    logger.error("Unhandled error in public document share metadata API route", {
      route: "GET /api/public/documento/[token]",
      errorName: error instanceof Error ? error.name : "UnknownError",
    });

    return jsonResponse(
      {
        error: {
          code: "INTERNAL_ERROR",
          message: "Erro interno ao consultar o documento compartilhado.",
        },
      },
      500,
    );
  }
}

export const GET = withPublicRateLimit(PUBLIC_RATE_LIMITS.documentShareView, viewDocumentShare);
