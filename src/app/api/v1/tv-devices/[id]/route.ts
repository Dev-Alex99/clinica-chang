import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { ZodError } from "zod";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { AuthorizationError } from "@/lib/auth/rbac";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import { logger } from "@/lib/logger";
import { revokeTvDevice, TvDeviceNotFoundError } from "@/lib/painel/tv-device-service";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

interface TvDeviceByIdRouteContext {
  readonly params: Promise<{ readonly id: string }>;
}

export async function DELETE(
  request: NextRequest,
  context: TvDeviceByIdRouteContext,
): Promise<NextResponse> {
  const tenant = await requireTenantContext(request);
  if (!tenant.ok) {
    return tenant.response;
  }
  const { actor, scope } = tenant;

  try {
    const { id } = await context.params;
    const clientMeta = extractRequestClientMetadata(request.headers);
    const revoked = await revokeTvDevice(scope, actor, id, clientMeta);
    return jsonResponse({ data: revoked }, 200);
  } catch (error: unknown) {
    if (error instanceof AuthorizationError) {
      return jsonResponse(
        { error: { code: error.code, message: error.userMessagePtBr } },
        error.statusCode,
      );
    }

    if (error instanceof TvDeviceNotFoundError) {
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
            message: "Identificador de dispositivo inválido.",
          },
        },
        422,
      );
    }

    logger.error("Unhandled error in TV device revoke API route", {
      route: "DELETE /api/v1/tv-devices/[id]",
      actorId: actor.userId,
      errorName: error instanceof Error ? error.name : "UnknownError",
    });

    return jsonResponse(
      {
        error: {
          code: "INTERNAL_ERROR",
          message: "Erro interno ao desconectar dispositivo de TV.",
        },
      },
      500,
    );
  }
}
