import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { checkRateLimit } from "@/lib/auth/rate-limit";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import { logger } from "@/lib/logger";
import {
  getTvDeviceCookieOptions,
  requestTvPairing,
  TV_DEVICE_COOKIE_NAME,
} from "@/lib/painel/tv-device-service";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

export async function POST(request: NextRequest): Promise<NextResponse> {
  const { ipAddress } = extractRequestClientMetadata(request.headers);
  const limit = checkRateLimit(`tv-pair:${ipAddress ?? "unknown"}`, {
    maxRequests: 10,
    windowMs: 10 * 60_000,
  });
  if (!limit.allowed) {
    return NextResponse.json(
      { error: { code: "RATE_LIMITED", message: "Muitas tentativas. Aguarde alguns minutos." } },
      {
        status: 429,
        headers: { ...NO_STORE_HEADERS, "Retry-After": String(limit.retryAfterSeconds) },
      },
    );
  }

  try {
    const pairing = await requestTvPairing();

    const response = NextResponse.json(
      {
        data: {
          pairingCode: pairing.pairingCodeFormatted,
          expiresAt: pairing.expiresAt.toISOString(),
        },
      },
      { status: 201, headers: NO_STORE_HEADERS },
    );

    response.cookies.set(
      TV_DEVICE_COOKIE_NAME,
      pairing.rawToken,
      getTvDeviceCookieOptions(),
    );

    return response;
  } catch (error: unknown) {
    logger.error("Unhandled error in public TV pairing request route", {
      route: "POST /api/public/painel/pair",
      errorName: error instanceof Error ? error.name : "UnknownError",
    });

    return NextResponse.json(
      {
        error: {
          code: "INTERNAL_ERROR",
          message: "Erro interno ao gerar código de pareamento da TV.",
        },
      },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }
}
