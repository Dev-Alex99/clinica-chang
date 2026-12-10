import { NextResponse } from "next/server";
import { logger } from "@/lib/logger";
import {
  getTvDeviceCookieOptions,
  requestTvPairing,
  TV_DEVICE_COOKIE_NAME,
} from "@/lib/painel/tv-device-service";
import { PUBLIC_RATE_LIMITS, withPublicRateLimit } from "@/lib/rate-limit/public-route";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

async function requestPairing(): Promise<NextResponse> {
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

export const POST = withPublicRateLimit(PUBLIC_RATE_LIMITS.tvPairing, requestPairing);
