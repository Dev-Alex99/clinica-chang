import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { ZodError } from "zod";
import {
  AdminResourceInUseError,
  deleteSpecialty,
  SpecialtyAlreadyExistsError,
  SpecialtyNotFoundError,
  updateSpecialty,
} from "@/lib/admin/admin-service";
import { updateSpecialtySchema } from "@/lib/admin/specialty-schemas";
import { AuthorizationError } from "@/lib/auth/rbac";
import { extractRequestClientMetadata, getCurrentActor } from "@/lib/auth/session";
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

function handleAdminSpecialtyError(
  error: unknown,
  route: string,
  actorId: string,
  specialtyId: string,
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
          message: "Dados da especialidade inválidos.",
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
    error instanceof SpecialtyNotFoundError ||
    error instanceof SpecialtyAlreadyExistsError ||
    error instanceof AdminResourceInUseError
  ) {
    return jsonResponse(
      { error: { code: error.code, message: error.userMessagePtBr } },
      error.statusCode,
    );
  }

  logger.error("Unhandled error in admin specialty API route", {
    route,
    actorId,
    specialtyId,
    errorName: error instanceof Error ? error.name : "UnknownError",
  });

  return jsonResponse(
    {
      error: {
        code: "INTERNAL_ERROR",
        message: "Erro interno ao processar operação na especialidade.",
      },
    },
    500,
  );
}

export async function PATCH(
  request: NextRequest,
  context: RouteContext,
): Promise<NextResponse> {
  const actor = await getCurrentActor();
  if (actor === null) {
    return jsonResponse(
      { error: { code: "UNAUTHORIZED", message: "Autenticação necessária." } },
      401,
    );
  }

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
    const parsed = updateSpecialtySchema.parse(body);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const updatedSpecialty = await updateSpecialty(actor, id, parsed, clientMeta);
    return jsonResponse({ data: updatedSpecialty }, 200);
  } catch (error: unknown) {
    return handleAdminSpecialtyError(
      error,
      "PATCH /api/v1/admin/specialties/[id]",
      actor.userId,
      id,
    );
  }
}

export async function DELETE(
  request: NextRequest,
  context: RouteContext,
): Promise<NextResponse> {
  const actor = await getCurrentActor();
  if (actor === null) {
    return jsonResponse(
      { error: { code: "UNAUTHORIZED", message: "Autenticação necessária." } },
      401,
    );
  }

  const { id } = await context.params;

  try {
    const clientMeta = extractRequestClientMetadata(request.headers);
    const deletedSpecialty = await deleteSpecialty(actor, id, clientMeta);
    return jsonResponse({ data: deletedSpecialty }, 200);
  } catch (error: unknown) {
    return handleAdminSpecialtyError(
      error,
      "DELETE /api/v1/admin/specialties/[id]",
      actor.userId,
      id,
    );
  }
}
