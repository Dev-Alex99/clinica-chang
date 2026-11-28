import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { ZodError } from "zod";
import { AuthorizationError } from "@/lib/auth/rbac";
import { extractRequestClientMetadata, getCurrentActor } from "@/lib/auth/session";
import { ClinicalValidationError } from "@/lib/clinical/clinical-service";
import {
  ConditionNotFoundError,
  createConditionSchema,
  createPatientCondition,
  listPatientConditions,
  patchConditionSchema,
  updatePatientCondition,
} from "@/lib/clinical/conditions-service";
import { logger } from "@/lib/logger";
import { patientIdParamSchema } from "@/lib/patients/patient-schemas";
import { PatientNotFoundError } from "@/lib/patients/patient-service";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

function handleConditionsRouteError(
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
    error instanceof PatientNotFoundError ||
    error instanceof ConditionNotFoundError ||
    error instanceof ClinicalValidationError
  ) {
    return jsonResponse(
      { error: { code: error.code, message: error.userMessagePtBr } },
      error.statusCode,
    );
  }

  logger.error("Unhandled error in patients/[id]/conditions API route", {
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

interface PatientConditionsRouteContext {
  readonly params: Promise<{ readonly id: string }>;
}

export async function GET(
  request: NextRequest,
  context: PatientConditionsRouteContext,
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
    const conditions = await listPatientConditions(actor, patientId, clientMeta);

    return jsonResponse({ data: conditions }, 200);
  } catch (error: unknown) {
    return handleConditionsRouteError(
      error,
      "GET /api/v1/patients/[id]/conditions",
      actor.userId,
    );
  }
}

export async function POST(
  request: NextRequest,
  context: PatientConditionsRouteContext,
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
    const parsedInput = createConditionSchema.parse(body);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const created = await createPatientCondition(actor, patientId, parsedInput, clientMeta);

    return jsonResponse({ data: created }, 201);
  } catch (error: unknown) {
    return handleConditionsRouteError(
      error,
      "POST /api/v1/patients/[id]/conditions",
      actor.userId,
    );
  }
}

export async function PATCH(
  request: NextRequest,
  context: PatientConditionsRouteContext,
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
    const parsedInput = patchConditionSchema.parse(body);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const updated = await updatePatientCondition(actor, patientId, parsedInput, clientMeta);

    return jsonResponse({ data: updated }, 200);
  } catch (error: unknown) {
    return handleConditionsRouteError(
      error,
      "PATCH /api/v1/patients/[id]/conditions",
      actor.userId,
    );
  }
}
