import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { ZodError } from "zod";
import { AuthorizationError } from "@/lib/auth/rbac";
import { extractRequestClientMetadata, getCurrentActor } from "@/lib/auth/session";
import {
  ClinicalDocumentNotFoundError,
  createClinicalDocument,
  createClinicalDocumentSchema,
  DocumentEncounterNotFoundError,
  DocumentPatientMismatchError,
  listClinicalDocuments,
  listClinicalDocumentsFilterSchema,
} from "@/lib/documents/document-service";
import {
  PrescriptionIssuanceRejectedError,
  PrescriptionSafetyAckRequiredError,
} from "@/lib/documents/prescription-issuance-policy";
import { logger } from "@/lib/logger";
import { createDocumentObjectStore } from "@/lib/storage/document-object-store";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

function handleDocumentRouteError(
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

  if (error instanceof PrescriptionSafetyAckRequiredError) {
    return jsonResponse(
      { error: { code: error.code, message: error.userMessagePtBr, alerts: error.alerts } },
      error.statusCode,
    );
  }

  if (error instanceof PrescriptionIssuanceRejectedError) {
    // The rejection carries its code, pt-BR message and details (blocked items, groups…).
    return jsonResponse({ error: error.rejection }, error.statusCode);
  }

  if (
    error instanceof ClinicalDocumentNotFoundError ||
    error instanceof DocumentEncounterNotFoundError ||
    error instanceof DocumentPatientMismatchError
  ) {
    return jsonResponse(
      { error: { code: error.code, message: error.userMessagePtBr } },
      error.statusCode,
    );
  }

  logger.error("Unhandled error in clinical documents API route", {
    route,
    actorId,
    errorName: error instanceof Error ? error.name : "UnknownError",
  });

  return jsonResponse(
    {
      error: {
        code: "INTERNAL_ERROR",
        message: "Erro interno ao processar a solicitação.",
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

    const parsedFilter = listClinicalDocumentsFilterSchema.parse(rawQuery);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const documents = await listClinicalDocuments(actor, parsedFilter, clientMeta);

    return jsonResponse({ data: documents }, 200);
  } catch (error: unknown) {
    return handleDocumentRouteError(error, "GET /api/v1/documents", actor.userId);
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
    const parsedInput = createClinicalDocumentSchema.parse(body);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const created = await createClinicalDocument(
      actor,
      parsedInput,
      clientMeta,
      createDocumentObjectStore(),
    );

    return jsonResponse({ data: created }, 201);
  } catch (error: unknown) {
    return handleDocumentRouteError(error, "POST /api/v1/documents", actor.userId);
  }
}
