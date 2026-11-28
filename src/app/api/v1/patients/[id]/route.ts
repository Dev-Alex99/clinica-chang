import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { ZodError } from "zod";
import { AuthorizationError } from "@/lib/auth/rbac";
import { extractRequestClientMetadata, getCurrentActor } from "@/lib/auth/session";
import { logger } from "@/lib/logger";
import {
  patientIdParamSchema,
  updatePatientSchema,
} from "@/lib/patients/patient-schemas";
import {
  DuplicatePatientError,
  getPatientById,
  PatientNotFoundError,
  updatePatient,
} from "@/lib/patients/patient-service";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

function handlePatientDetailRouteError(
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

  if (error instanceof DuplicatePatientError) {
    return jsonResponse(
      {
        error: {
          code: error.code,
          message: error.userMessagePtBr,
          field: error.field,
        },
      },
      error.statusCode,
    );
  }

  if (error instanceof PatientNotFoundError) {
    return jsonResponse(
      { error: { code: error.code, message: error.userMessagePtBr } },
      error.statusCode,
    );
  }

  logger.error("Unhandled error in patient detail API route", {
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

interface PatientRouteContext {
  readonly params: Promise<{ readonly id: string }>;
}

export async function GET(
  request: NextRequest,
  context: PatientRouteContext,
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
    const patientId = patientIdParamSchema.parse(id);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const patient = await getPatientById(actor, patientId, clientMeta);

    return jsonResponse({ data: patient }, 200);
  } catch (error: unknown) {
    return handlePatientDetailRouteError(error, "GET /api/v1/patients/[id]", actor.userId);
  }
}

export async function PATCH(
  request: NextRequest,
  context: PatientRouteContext,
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
    const patientId = patientIdParamSchema.parse(id);
    const parsedInput = updatePatientSchema.parse(body);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const updated = await updatePatient(actor, patientId, parsedInput, clientMeta);

    return jsonResponse({ data: updated }, 200);
  } catch (error: unknown) {
    return handlePatientDetailRouteError(error, "PATCH /api/v1/patients/[id]", actor.userId);
  }
}
