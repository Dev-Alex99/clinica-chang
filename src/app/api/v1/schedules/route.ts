import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { ZodError } from "zod";
import { AuthorizationError } from "@/lib/auth/rbac";
import { extractRequestClientMetadata, getCurrentActor } from "@/lib/auth/session";
import { logger } from "@/lib/logger";
import {
  listProfessionalSchedules,
  listSchedulesQuerySchema,
  saveProfessionalSchedules,
  saveProfessionalSchedulesSchema,
  ScheduleValidationError,
} from "@/lib/schedules/schedule-service";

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

export async function GET(request: NextRequest): Promise<NextResponse> {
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
    const rawParams: Record<string, string> = {};
    for (const [key, value] of request.nextUrl.searchParams.entries()) {
      if (value.trim().length > 0) {
        rawParams[key] = value;
      }
    }

    const parsedQuery = listSchedulesQuerySchema.parse(rawParams);
    const items = await listProfessionalSchedules(actor, parsedQuery);

    return NextResponse.json(
      { data: items },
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
            message: "Parâmetros de consulta inválidos.",
            issues: formatZodIssues(error),
          },
        },
        { status: 422, headers: NO_STORE_HEADERS },
      );
    }

    logger.error("Failed to list professional schedules", {
      userId: actor.userId,
      errorName: error instanceof Error ? error.name : "UnknownError",
    });

    return NextResponse.json(
      {
        error: {
          code: "INTERNAL_SERVER_ERROR",
          message: "Erro interno ao listar grades de horários.",
        },
      },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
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
    const parsedBody = saveProfessionalSchedulesSchema.parse(rawBody);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const saved = await saveProfessionalSchedules(actor, parsedBody, clientMeta);

    return NextResponse.json(
      { data: saved },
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
            message: "Dados da grade de horários inválidos.",
            issues: formatZodIssues(error),
          },
        },
        { status: 422, headers: NO_STORE_HEADERS },
      );
    }

    if (error instanceof ScheduleValidationError) {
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

    logger.error("Failed to save professional schedules", {
      userId: actor.userId,
      errorName: error instanceof Error ? error.name : "UnknownError",
    });

    return NextResponse.json(
      {
        error: {
          code: "INTERNAL_SERVER_ERROR",
          message: "Erro interno ao salvar grade de horários.",
        },
      },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }
}
