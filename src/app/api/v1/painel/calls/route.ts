import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { AuthorizationError } from "@/lib/auth/rbac";
import { findTenantContext } from "@/lib/auth/tenant-context";
import { logger } from "@/lib/logger";
import {
  getPainelCalls,
  getPainelCallsForTvDevice,
} from "@/lib/painel/painel-service";
import { getCurrentTvDevice } from "@/lib/painel/tv-device-service";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const tenant = await findTenantContext(request);

  if (tenant !== null) {
    const { actor, scope } = tenant;
    try {
      const payload = await getPainelCalls(scope, actor);
      return jsonResponse({ data: payload }, 200);
    } catch (error: unknown) {
      if (error instanceof AuthorizationError) {
        return jsonResponse(
          { error: { code: error.code, message: error.userMessagePtBr } },
          error.statusCode,
        );
      }

      logger.error("Unhandled error in painel calls API route", {
        route: "GET /api/v1/painel/calls",
        actorId: actor.userId,
        errorName: error instanceof Error ? error.name : "UnknownError",
      });

      return jsonResponse(
        {
          error: {
            code: "INTERNAL_ERROR",
            message: "Erro interno ao carregar as chamadas do painel.",
          },
        },
        500,
      );
    }
  }

  const tvDevice = await getCurrentTvDevice();
  if (tvDevice === null || tvDevice.status !== "PAIRED") {
    return jsonResponse(
      { error: { code: "UNAUTHORIZED", message: "Autenticação necessária." } },
      401,
    );
  }

  try {
    const payload = await getPainelCallsForTvDevice(tvDevice);
    return jsonResponse({ data: payload }, 200);
  } catch (error: unknown) {
    if (error instanceof AuthorizationError) {
      return jsonResponse(
        { error: { code: error.code, message: error.userMessagePtBr } },
        error.statusCode,
      );
    }

    logger.error("Unhandled error in painel calls API route for TV device", {
      route: "GET /api/v1/painel/calls",
      tvDeviceId: tvDevice.id,
      errorName: error instanceof Error ? error.name : "UnknownError",
    });

    return jsonResponse(
      {
        error: {
          code: "INTERNAL_ERROR",
          message: "Erro interno ao carregar as chamadas do painel.",
        },
      },
      500,
    );
  }
}
