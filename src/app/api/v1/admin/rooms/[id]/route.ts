import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { ZodError } from "zod";
import {
  AdminResourceInUseError,
  RoomAlreadyExistsError,
  RoomNotFoundError,
} from "@/lib/admin/clinic-catalog-errors";
import { deleteRoom, updateRoom, updateRoomSchema } from "@/lib/admin/rooms-service";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { AuthorizationError } from "@/lib/auth/rbac";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import { logger } from "@/lib/logger";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

interface RouteContext {
  readonly params: Promise<{ readonly id: string }>;
}

function handleAdminRoomError(
  error: unknown,
  route: string,
  actorId: string,
  roomId: string,
): NextResponse {
  if (error instanceof AuthorizationError) {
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
          message: "Dados da sala inválidos.",
          details: error.issues.map((issue) => ({
            path: issue.path.join("."),
            message: issue.message,
          })),
        },
      },
      422,
    );
  }

  if (
    error instanceof RoomNotFoundError ||
    error instanceof RoomAlreadyExistsError ||
    error instanceof AdminResourceInUseError
  ) {
    return jsonResponse(
      { error: { code: error.code, message: error.userMessagePtBr } },
      error.statusCode,
    );
  }

  logger.error("Unhandled error in admin room API route", {
    route,
    actorId,
    roomId,
    errorName: error instanceof Error ? error.name : "UnknownError",
  });

  return jsonResponse(
    {
      error: {
        code: "INTERNAL_ERROR",
        message: "Erro interno ao processar operação na sala.",
      },
    },
    500,
  );
}

export async function PATCH(
  request: NextRequest,
  context: RouteContext,
): Promise<NextResponse> {
  const tenant = await requireTenantContext(request);
  if (!tenant.ok) {
    return tenant.response;
  }
  const { actor, scope } = tenant;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse(
      { error: { code: "INVALID_JSON", message: "Corpo da requisição inválido." } },
      400,
    );
  }

  const { id } = await context.params;

  try {
    const parsed = updateRoomSchema.parse(body);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const updatedRoom = await updateRoom(scope, actor, id, parsed, clientMeta);
    return jsonResponse({ data: updatedRoom }, 200);
  } catch (error: unknown) {
    return handleAdminRoomError(error, "PATCH /api/v1/admin/rooms/[id]", actor.userId, id);
  }
}

export async function DELETE(
  request: NextRequest,
  context: RouteContext,
): Promise<NextResponse> {
  const tenant = await requireTenantContext(request);
  if (!tenant.ok) {
    return tenant.response;
  }
  const { actor, scope } = tenant;

  const { id } = await context.params;

  try {
    const clientMeta = extractRequestClientMetadata(request.headers);
    const deletedRoom = await deleteRoom(scope, actor, id, clientMeta);
    return jsonResponse({ data: deletedRoom }, 200);
  } catch (error: unknown) {
    return handleAdminRoomError(error, "DELETE /api/v1/admin/rooms/[id]", actor.userId, id);
  }
}
