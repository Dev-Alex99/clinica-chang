import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { ZodError } from "zod";
import { AuthorizationError } from "@/lib/auth/rbac";
import { extractRequestClientMetadata, getCurrentActor } from "@/lib/auth/session";
import {
  clinicalRecordIdParamSchema,
  updateClinicalRecordSchema,
} from "@/lib/clinical/clinical-schemas";
import {
  ClinicalRecordImmutableError,
  ClinicalRecordNotFoundError,
  ClinicalRecordStaleError,
  ClinicalValidationError,
  getClinicalRecordById,
  updateClinicalRecord,
} from "@/lib/clinical/clinical-service";
import { logger } from "@/lib/logger";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

function handleClinicalRecordDetailError(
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
    error instanceof ClinicalRecordNotFoundError ||
    error instanceof ClinicalRecordImmutableError ||
    error instanceof ClinicalRecordStaleError ||
    error instanceof ClinicalValidationError
  ) {
    return jsonResponse(
      { error: { code: error.code, message: error.userMessagePtBr } },
      error.statusCode,
    );
  }

  logger.error("Unhandled error in clinical-records/[id] API route", {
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

interface ClinicalRecordRouteContext {
  readonly params: Promise<{ readonly id: string }>;
}

export async function GET(
  request: NextRequest,
  context: ClinicalRecordRouteContext,
): Promise<NextResponse> {
  const actor = await getCurrentActor();
  if (actor === null) {
    return jsonResponse(
      { error: { code: "UNAUTHORIZED", message: "Autenticação necessária." } },
      401,
    );
  }

  try {
    const { id } = await context.params;
    const recordId = clinicalRecordIdParamSchema.parse(id);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const record = await getClinicalRecordById(actor, recordId, clientMeta);

    return jsonResponse({ data: record }, 200);
  } catch (error: unknown) {
    return handleClinicalRecordDetailError(
      error,
      "GET /api/v1/clinical-records/[id]",
      actor.userId,
    );
  }
}

export async function PATCH(
  request: NextRequest,
  context: ClinicalRecordRouteContext,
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

  try {
    const { id } = await context.params;
    const recordId = clinicalRecordIdParamSchema.parse(id);
    const parsedInput = updateClinicalRecordSchema.parse(body);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const updated = await updateClinicalRecord(actor, recordId, parsedInput, clientMeta);

    return jsonResponse({ data: updated }, 200);
  } catch (error: unknown) {
    return handleClinicalRecordDetailError(
      error,
      "PATCH /api/v1/clinical-records/[id]",
      actor.userId,
    );
  }
}
