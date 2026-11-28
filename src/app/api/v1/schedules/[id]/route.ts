import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { ZodError } from "zod";
import { AuthorizationError } from "@/lib/auth/rbac";
import { extractRequestClientMetadata, getCurrentActor } from "@/lib/auth/session";
import { logger } from "@/lib/logger";
import {
  deleteProfessionalScheduleBlock,
  scheduleBlockIdParamSchema,
  ScheduleBlockNotFoundError,
} from "@/lib/schedules/schedule-service";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

function formatZodIssues(error: ZodError): Array<{ path: string; message: string }> {
  return error.issues.map((issue) => ({
    path: issue.path.join("."),
    message: issue.message,
  }));
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const actor = await getCurrentActor();
  if (actor === null) {
    return NextResponse.json(
      {
        error: {
          code: "UNAUTHORIZED",
          message: "Autenticação obrigatória.",
        },
      },
      { status: 401, headers: NO_STORE_HEADERS },
    );
  }

  try {
    const rawParams = await context.params;
    const { id } = scheduleBlockIdParamSchema.parse(rawParams);
    const clientMeta = extractRequestClientMetadata(request.headers);

    const deleted = await deleteProfessionalScheduleBlock(actor, id, clientMeta);

    return NextResponse.json(
      { data: deleted },
      { status: 200, headers: NO_STORE_HEADERS },
    );
  } catch (error: unknown) {
    if (error instanceof AuthorizationError) {
      return NextResponse.json(
        {
          error: {
            code: error.code,
            message: error.userMessagePtBr,
          },
        },
        { status: 403, headers: NO_STORE_HEADERS },
      );
    }

    if (error instanceof ZodError) {
      return NextResponse.json(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "Identificador de bloco de horário inválido.",
            issues: formatZodIssues(error),
          },
        },
        { status: 422, headers: NO_STORE_HEADERS },
      );
    }

    if (error instanceof ScheduleBlockNotFoundError) {
      return NextResponse.json(
        {
          error: {
            code: error.code,
            message: error.userMessagePtBr,
          },
        },
        { status: 404, headers: NO_STORE_HEADERS },
      );
    }

    logger.error("Failed to delete professional schedule block", {
      userId: actor.userId,
      errorName: error instanceof Error ? error.name : "UnknownError",
    });

    return NextResponse.json(
      {
        error: {
          code: "INTERNAL_SERVER_ERROR",
          message: "Erro interno ao excluir bloco de horário.",
        },
      },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }
}
