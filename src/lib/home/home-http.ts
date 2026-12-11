import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { AuthorizationError } from "@/lib/auth/rbac";
import { ExamOrderNotFoundError } from "@/lib/clinical/exam-orders-service";
import { EncounterNotFoundError, EncounterValidationError } from "@/lib/encounters/encounter-errors";
import { logger } from "@/lib/logger";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

export function homeJsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

/** Maps the errors of the professional home's routes (inbox, agenda, result review, draft access) to HTTP. */
export function homeRouteErrorResponse(error: unknown, route: string, actorId: string): NextResponse {
  if (
    error instanceof AuthorizationError ||
    error instanceof ExamOrderNotFoundError ||
    error instanceof EncounterNotFoundError ||
    error instanceof EncounterValidationError
  ) {
    return homeJsonResponse({ error: { code: error.code, message: error.userMessagePtBr } }, error.statusCode);
  }
  if (error instanceof ZodError) {
    return homeJsonResponse(
      {
        error: {
          code: "VALIDATION_ERROR",
          message: error.issues[0]?.message ?? "Dados inválidos.",
          details: error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })),
        },
      },
      422,
    );
  }
  logger.error("Unhandled error in a professional home API route", {
    route,
    actorId,
    errorName: error instanceof Error ? error.name : "UnknownError",
  });
  return homeJsonResponse({ error: { code: "INTERNAL_ERROR", message: "Erro interno ao processar a solicitação." } }, 500);
}
