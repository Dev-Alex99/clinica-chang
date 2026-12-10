import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { ZodError } from "zod";
import { getAdminOverview } from "@/lib/admin/admin-overview-service";
import { RoomAlreadyExistsError, RoomNotFoundError } from "@/lib/admin/clinic-catalog-errors";
import {
  createRoom,
  createRoomSchema,
  toggleRoomActive,
  toggleRoomActiveSchema,
} from "@/lib/admin/rooms-service";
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

function handleAdminOverviewError(
  error: unknown,
  route: string,
  actorId: string,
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
          message: "Dados inválidos.",
          details: error.issues.map((issue) => ({
            path: issue.path.join("."),
            message: issue.message,
          })),
        },
      },
      422,
    );
  }

  if (error instanceof RoomNotFoundError || error instanceof RoomAlreadyExistsError) {
    return jsonResponse(
      { error: { code: error.code, message: error.userMessagePtBr } },
      error.statusCode,
    );
  }

  logger.error("Unhandled error in admin overview API route", {
    route,
    actorId,
    errorName: error instanceof Error ? error.name : "UnknownError",
  });

  return jsonResponse(
    {
      error: {
        code: "INTERNAL_ERROR",
        message: "Erro interno ao carregar o painel administrativo.",
      },
    },
    500,
  );
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const tenant = await requireTenantContext(request);
  if (!tenant.ok) {
    return tenant.response;
  }
  const { actor, scope } = tenant;

  try {
    const overview = await getAdminOverview(scope, actor);
    return jsonResponse({ data: overview }, 200);
  } catch (error: unknown) {
    return handleAdminOverviewError(error, "GET /api/v1/admin/overview", actor.userId);
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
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

  try {
    const parsed = createRoomSchema.parse(body);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const createdRoom = await createRoom(scope, actor, parsed, clientMeta);

    return jsonResponse({ data: createdRoom }, 201);
  } catch (error: unknown) {
    return handleAdminOverviewError(error, "POST /api/v1/admin/overview", actor.userId);
  }
}

export async function PATCH(request: NextRequest): Promise<NextResponse> {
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

  try {
    const parsed = toggleRoomActiveSchema.parse(body);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const updatedRoom = await toggleRoomActive(scope, actor, parsed.roomId, parsed.isActive, clientMeta);

    return jsonResponse({ data: updatedRoom }, 200);
  } catch (error: unknown) {
    return handleAdminOverviewError(error, "PATCH /api/v1/admin/overview", actor.userId);
  }
}
