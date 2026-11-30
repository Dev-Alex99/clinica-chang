import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { ZodError } from "zod";
import { AuthorizationError } from "@/lib/auth/rbac";
import { extractRequestClientMetadata, getCurrentActor } from "@/lib/auth/session";
import {
  ConsentTermConflictError,
  ConsentTermNotFoundError,
  createConsentTerm,
  createConsentTermSchema,
  listPatientConsents,
  listPatientConsentsFilterSchema,
} from "@/lib/consents/consent-service";
import { logger } from "@/lib/logger";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

function handleConsentRouteError(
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
          message: "Dados inválidos.",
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
    error instanceof ConsentTermNotFoundError ||
    error instanceof ConsentTermConflictError
  ) {
    return jsonResponse(
      { error: { code: error.code, message: error.userMessagePtBr } },
      error.statusCode,
    );
  }

  logger.error("Unhandled error in consents API route", {
    route,
    actorId,
    errorName: error instanceof Error ? error.name : "UnknownError",
  });

  return jsonResponse(
    {
      error: {
        code: "INTERNAL_ERROR",
        message: "Erro interno ao processar a solicitação de termo de consentimento.",
      },
    },
    500,
  );
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const actor = await getCurrentActor();
  if (actor === null) {
    return jsonResponse(
      { error: { code: "UNAUTHORIZED", message: "Autenticação necessária." } },
      401,
    );
  }

  try {
    const rawQuery: Record<string, string> = {};
    request.nextUrl.searchParams.forEach((value, key) => {
      rawQuery[key] = value;
    });

    const parsedFilter = listPatientConsentsFilterSchema.parse(rawQuery);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const consents = await listPatientConsents(actor, parsedFilter, clientMeta);

    return jsonResponse({ data: consents }, 200);
  } catch (error: unknown) {
    return handleConsentRouteError(error, "GET /api/v1/consents", actor.userId);
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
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

  try {
    const parsedInput = createConsentTermSchema.parse(body);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const created = await createConsentTerm(actor, parsedInput, clientMeta);

    return jsonResponse({ data: created }, 201);
  } catch (error: unknown) {
    return handleConsentRouteError(error, "POST /api/v1/consents", actor.userId);
  }
}
