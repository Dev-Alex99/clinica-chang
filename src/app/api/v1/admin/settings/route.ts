import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { ZodError } from "zod";
import {
  ClinicSettingsConflictError,
  getClinicSettings,
  updateClinicSettings,
  updateClinicSettingsSchema,
} from "@/lib/admin/clinic-settings-service";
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

function handleClinicSettingsError(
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
          message: "Dados das configurações da clínica inválidos.",
          details: error.issues.map((issue) => ({
            path: issue.path.join("."),
            message: issue.message,
          })),
        },
      },
      422,
    );
  }

  if (error instanceof ClinicSettingsConflictError) {
    return jsonResponse(
      { error: { code: error.code, message: error.userMessagePtBr } },
      error.statusCode,
    );
  }

  logger.error("Unhandled error in admin clinic settings API route", {
    route,
    actorId,
    errorName: error instanceof Error ? error.name : "UnknownError",
  });

  return jsonResponse(
    {
      error: {
        code: "INTERNAL_ERROR",
        message: "Erro interno ao gerenciar configurações da clínica.",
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
    const settings = await getClinicSettings(scope, actor);
    return jsonResponse({ settings }, 200);
  } catch (error: unknown) {
    return handleClinicSettingsError(error, "GET /api/v1/admin/settings", actor.userId);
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
    const parsed = updateClinicSettingsSchema.parse(body);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const settings = await updateClinicSettings(scope, actor, parsed, clientMeta);
    return jsonResponse({ settings }, 200);
  } catch (error: unknown) {
    return handleClinicSettingsError(
      error,
      "PATCH /api/v1/admin/settings",
      actor.userId,
    );
  }
}
