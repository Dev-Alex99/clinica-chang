import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { AuthorizationError } from "@/lib/auth/rbac";
import { logger } from "@/lib/logger";
import { ClinicalTemplateNotFoundError, ClinicalTemplateValidationError } from "./template-service";

/** HTTP mapping shared by the `/api/v1/templates` routes. */

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

export function templateJsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

export function invalidJsonResponse(): NextResponse {
  return templateJsonResponse({ error: { code: "INVALID_JSON", message: "Corpo da requisição inválido." } }, 400);
}

export function templateErrorResponse(error: unknown, route: string, actorId: string): NextResponse {
  if (
    error instanceof AuthorizationError ||
    error instanceof ClinicalTemplateNotFoundError ||
    error instanceof ClinicalTemplateValidationError
  ) {
    return templateJsonResponse({ error: { code: error.code, message: error.userMessagePtBr } }, error.statusCode);
  }

  if (error instanceof ZodError) {
    const first = error.issues[0]?.message;
    return templateJsonResponse(
      {
        error: {
          code: "VALIDATION_ERROR",
          message: first ?? "Dados inválidos.",
          details: error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })),
        },
      },
      422,
    );
  }

  logger.error("Unhandled error in clinical templates API route", {
    route,
    actorId,
    errorName: error instanceof Error ? error.name : "UnknownError",
  });
  return templateJsonResponse(
    { error: { code: "INTERNAL_ERROR", message: "Erro interno ao processar a solicitação." } },
    500,
  );
}
