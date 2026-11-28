import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { ZodError } from "zod";
import { AuthorizationError } from "@/lib/auth/rbac";
import { getCurrentActor } from "@/lib/auth/session";
import { logger } from "@/lib/logger";
import {
  getDaySlotsGrid,
  getWeekOccupancy,
  slotsQuerySchema,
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

    const parsedQuery = slotsQuerySchema.parse(rawParams);
    const serviceQuery: { date?: string; professionalId?: string } = {};
    if (parsedQuery.date !== undefined) {
      serviceQuery.date = parsedQuery.date;
    }
    if (parsedQuery.professionalId !== undefined) {
      serviceQuery.professionalId = parsedQuery.professionalId;
    }

    if (parsedQuery.mode === "week") {
      const result = await getWeekOccupancy(actor, serviceQuery);
      return NextResponse.json(
        { data: result },
        { status: 200, headers: NO_STORE_HEADERS },
      );
    }

    const result = await getDaySlotsGrid(actor, serviceQuery);
    return NextResponse.json(
      { data: result },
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
            message: "Parâmetros de consulta de horários inválidos.",
            issues: formatZodIssues(error),
          },
        },
        { status: 422, headers: NO_STORE_HEADERS },
      );
    }

    logger.error("Failed to compute appointment slots", {
      userId: actor.userId,
      errorName: error instanceof Error ? error.name : "UnknownError",
    });

    return NextResponse.json(
      {
        error: {
          code: "INTERNAL_SERVER_ERROR",
          message: "Erro interno ao consultar disponibilidade de horários.",
        },
      },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }
}
