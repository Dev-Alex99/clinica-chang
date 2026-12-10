import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { findTenantContext } from "@/lib/auth/tenant-context";
import { logger } from "@/lib/logger";
import { getCurrentTvDevice } from "@/lib/painel/tv-device-service";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const [tvDevice, actor] = await Promise.all([
      getCurrentTvDevice(),
      findTenantContext(request).then((tenant) => tenant?.actor ?? null),
    ]);

    if (tvDevice !== null) {
      if (tvDevice.status === "PAIRED") {
        return jsonResponse(
          {
            data: {
              status: "PAIRED" as const,
              label: tvDevice.label,
            },
          },
          200,
        );
      }

      if (tvDevice.status === "PENDING") {
        return jsonResponse(
          {
            data: {
              status: "PENDING" as const,
              label: tvDevice.label,
              ...(tvDevice.pairingCodeFormatted !== null
                ? { pairingCode: tvDevice.pairingCodeFormatted }
                : {}),
              expiresAt: tvDevice.pairingExpiresAt.toISOString(),
            },
          },
          200,
        );
      }

      if (tvDevice.status === "REVOKED") {
        if (actor !== null) {
          return jsonResponse(
            {
              data: {
                status: "PAIRED" as const,
                viaStaffSession: true,
              },
            },
            200,
          );
        }

        return jsonResponse(
          {
            data: {
              status: "REVOKED" as const,
            },
          },
          200,
        );
      }
    }

    if (actor !== null) {
      return jsonResponse(
        {
          data: {
            status: "PAIRED" as const,
            viaStaffSession: true,
          },
        },
        200,
      );
    }

    return jsonResponse(
      {
        data: {
          status: "UNPAIRED" as const,
        },
      },
      200,
    );
  } catch (error: unknown) {
    logger.error("Unhandled error in public TV pairing status route", {
      route: "GET /api/public/painel/status",
      errorName: error instanceof Error ? error.name : "UnknownError",
    });

    return jsonResponse(
      {
        error: {
          code: "INTERNAL_ERROR",
          message: "Erro interno ao verificar o status do painel.",
        },
      },
      500,
    );
  }
}
