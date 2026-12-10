import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { ZodError } from "zod";
import {
  AdminUserConflictError,
  AdminUserInUseError,
  AdminUserNotFoundError,
  AdminUserValidationError,
  deleteAdminUser,
  getAdminUser,
  updateAdminUser,
  updateAdminUserSchema,
} from "@/lib/admin/users-service";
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

/** One member of the active clinic; a user who is not a member here is not found (404). */
export async function GET(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  const tenant = await requireTenantContext(request);
  if (!tenant.ok) {
    return tenant.response;
  }
  const { actor, scope } = tenant;
  const { id } = await context.params;

  try {
    const user = await getAdminUser(scope, actor, id);
    return jsonResponse({ user }, 200);
  } catch (error: unknown) {
    if (error instanceof AuthorizationError || error instanceof AdminUserNotFoundError) {
      return jsonResponse(
        { error: { code: error.code, message: error.userMessagePtBr } },
        error.statusCode,
      );
    }
    logger.error("Unhandled error in admin user read API route", {
      route: "GET /api/v1/admin/users/[id]",
      actorId: actor.userId,
      targetUserId: id,
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
    return jsonResponse(
      { error: { code: "INTERNAL_ERROR", message: "Erro interno ao carregar usuário." } },
      500,
    );
  }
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
    const parsed = updateAdminUserSchema.parse(body);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const user = await updateAdminUser(scope, actor, id, parsed, clientMeta);
    return jsonResponse({ user }, 200);
  } catch (error: unknown) {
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
            message: "Dados de atualização inválidos.",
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
      error instanceof AdminUserConflictError ||
      error instanceof AdminUserNotFoundError ||
      error instanceof AdminUserValidationError
    ) {
      return jsonResponse(
        { error: { code: error.code, message: error.userMessagePtBr } },
        error.statusCode,
      );
    }

    logger.error("Unhandled error in admin user update API route", {
      route: "PATCH /api/v1/admin/users/[id]",
      actorId: actor.userId,
      targetUserId: id,
      errorName: error instanceof Error ? error.name : "UnknownError",
    });

    return jsonResponse(
      {
        error: {
          code: "INTERNAL_ERROR",
          message: "Erro interno ao atualizar usuário.",
        },
      },
      500,
    );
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
    const deleted = await deleteAdminUser(scope, actor, id, clientMeta);
    return jsonResponse({ data: deleted }, 200);
  } catch (error: unknown) {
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
            message: "ID de usuário inválido.",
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
      error instanceof AdminUserNotFoundError ||
      error instanceof AdminUserValidationError ||
      error instanceof AdminUserInUseError
    ) {
      return jsonResponse(
        { error: { code: error.code, message: error.userMessagePtBr } },
        error.statusCode,
      );
    }

    logger.error("Unhandled error in admin user delete API route", {
      route: "DELETE /api/v1/admin/users/[id]",
      actorId: actor.userId,
      targetUserId: id,
      errorName: error instanceof Error ? error.name : "UnknownError",
    });

    return jsonResponse(
      {
        error: {
          code: "INTERNAL_ERROR",
          message: "Erro interno ao excluir usuário.",
        },
      },
      500,
    );
  }
}
