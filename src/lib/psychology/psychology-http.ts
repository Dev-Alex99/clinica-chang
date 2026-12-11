import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { AuthorizationError } from "@/lib/auth/rbac";
import { logger } from "@/lib/logger";
import {
  PsychologyEncounterNotFoundError,
  PsychologyRecordConflictError,
  PsychologyRecordImmutableError,
  PsychologyRecordNotFoundError,
} from "./psychology-service";

/** HTTP mapping shared by the `/api/v1/psychology-records` routes. Never echoes record content. */

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

export function psychologyJsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

export function psychologyErrorResponse(error: unknown, route: string, actorId: string): NextResponse {
  if (
    error instanceof AuthorizationError ||
    error instanceof PsychologyRecordNotFoundError ||
    error instanceof PsychologyEncounterNotFoundError ||
    error instanceof PsychologyRecordImmutableError ||
    error instanceof PsychologyRecordConflictError
  ) {
    return psychologyJsonResponse({ error: { code: error.code, message: error.userMessagePtBr } }, error.statusCode);
  }

  if (error instanceof ZodError) {
    return psychologyJsonResponse(
      {
        error: {
          code: "VALIDATION_ERROR",
          message: "Dados inválidos.",
          details: error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })),
        },
      },
      422,
    );
  }

  logger.error("Unhandled error in psychology record API route", {
    route,
    actorId,
    errorName: error instanceof Error ? error.name : "UnknownError",
  });
  return psychologyJsonResponse(
    { error: { code: "INTERNAL_ERROR", message: "Erro interno ao processar a solicitação." } },
    500,
  );
}
