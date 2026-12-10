import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { ZodError } from "zod";
import {
  AdminUserConflictError,
  AdminUserValidationError,
  createAdminUserSchema,
  listAdminUsers,
} from "@/lib/admin/users-service";
import { inviteClinicMember } from "@/lib/invitations/invitation-service";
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

function handleAdminUsersError(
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
          message: "Dados de usuário inválidos.",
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
    error instanceof AdminUserValidationError
  ) {
    return jsonResponse(
      { error: { code: error.code, message: error.userMessagePtBr } },
      error.statusCode,
    );
  }

  logger.error("Unhandled error in admin users API route", {
    route,
    actorId,
    errorName: error instanceof Error ? error.name : "UnknownError",
  });

  return jsonResponse(
    {
      error: {
        code: "INTERNAL_ERROR",
        message: "Erro interno ao gerenciar usuários.",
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
    const users = await listAdminUsers(scope, actor);
    return jsonResponse({ users }, 200);
  } catch (error: unknown) {
    return handleAdminUsersError(error, "GET /api/v1/admin/users", actor.userId);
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
    const parsed = createAdminUserSchema.parse(body);
    const clientMeta = extractRequestClientMetadata(request.headers);
    // Spec 02, ticket 14: the same status and shape whether or not the email had an account.
    const { invitation } = await inviteClinicMember(scope, actor, parsed, clientMeta);
    return jsonResponse(
      {
        message: "Convite criado; entregue o código ao profissional.",
        invitation: { email: invitation.email, code: invitation.code, expiresAt: invitation.expiresAt.toISOString() },
      },
      201,
    );
  } catch (error: unknown) {
    return handleAdminUsersError(error, "POST /api/v1/admin/users", actor.userId);
  }
}
