import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { ZodError } from "zod";
import {
  appointmentIdParamSchema,
  updateAppointmentSchema,
} from "@/lib/appointments/appointment-schemas";
import {
  AppointmentNotFoundError,
  AppointmentValidationError,
  InvalidAppointmentTransitionError,
  ScheduleConflictError,
  updateAppointment,
} from "@/lib/appointments/appointment-service";
import { AuthorizationError } from "@/lib/auth/rbac";
import { extractRequestClientMetadata, getCurrentActor } from "@/lib/auth/session";
import { logger } from "@/lib/logger";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

function extractPgErrorCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) {
    return undefined;
  }
  if ("code" in error && typeof error.code === "string") {
    return error.code;
  }
  if ("cause" in error && typeof error.cause === "object" && error.cause !== null) {
    if ("code" in error.cause && typeof error.cause.code === "string") {
      return error.cause.code;
    }
  }
  return undefined;
}

function formatZodIssues(error: ZodError): Array<{ path: string; message: string }> {
  return error.issues.map((issue) => ({
    path: issue.path.join("."),
    message: issue.message,
  }));
}

export async function PATCH(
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

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json(
      {
        error: {
          code: "INVALID_JSON",
          message: "Corpo da requisição JSON inválido.",
        },
      },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  try {
    const rawParams = await context.params;
    const { id } = appointmentIdParamSchema.parse(rawParams);
    const parsedBody = updateAppointmentSchema.parse(rawBody);
    const clientMeta = extractRequestClientMetadata(request.headers);

    const updated = await updateAppointment(actor, id, parsedBody, clientMeta);

    return NextResponse.json(
      { data: updated },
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
            message: "Dados de atualização do agendamento inválidos.",
            issues: formatZodIssues(error),
          },
        },
        { status: 422, headers: NO_STORE_HEADERS },
      );
    }

    if (error instanceof AppointmentValidationError) {
      return NextResponse.json(
        {
          error: {
            code: error.code,
            message: error.userMessagePtBr,
          },
        },
        { status: 422, headers: NO_STORE_HEADERS },
      );
    }

    if (error instanceof AppointmentNotFoundError) {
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

    if (error instanceof ScheduleConflictError) {
      return NextResponse.json(
        {
          error: {
            code: error.code,
            message: error.userMessagePtBr,
            conflictingAppointmentId: error.conflictingAppointmentId,
          },
        },
        { status: 409, headers: NO_STORE_HEADERS },
      );
    }

    if (error instanceof InvalidAppointmentTransitionError) {
      return NextResponse.json(
        {
          error: {
            code: error.code,
            message: error.userMessagePtBr,
          },
        },
        { status: 409, headers: NO_STORE_HEADERS },
      );
    }

    if (extractPgErrorCode(error) === "23503") {
      return NextResponse.json(
        {
          error: {
            code: "INVALID_REFERENCE",
            message:
              "Referência inválida: profissional, especialidade ou sala não encontrado.",
          },
        },
        { status: 422, headers: NO_STORE_HEADERS },
      );
    }

    logger.error("Failed to update appointment", {
      userId: actor.userId,
      errorName: error instanceof Error ? error.name : "UnknownError",
    });

    return NextResponse.json(
      {
        error: {
          code: "INTERNAL_SERVER_ERROR",
          message: "Erro interno ao atualizar agendamento.",
        },
      },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }
}
