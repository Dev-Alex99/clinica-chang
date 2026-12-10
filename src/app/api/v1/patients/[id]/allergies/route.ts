import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { ZodError } from "zod";
import { AuthorizationError } from "@/lib/auth/rbac";
import { listPendingAllergyReports } from "@/lib/clinical/allergy-report-service";
import { extractRequestClientMetadata, getCurrentActor } from "@/lib/auth/session";
import {
  createAllergySchema,
  patchAllergyBodySchema,
  updateAllergySchema,
} from "@/lib/clinical/clinical-schemas";
import {
  AllergyNotFoundError,
  ClinicalValidationError,
  createPatientAllergy,
  listPatientAllergies,
  updatePatientAllergy,
} from "@/lib/clinical/clinical-service";
import { logger } from "@/lib/logger";
import { patientIdParamSchema } from "@/lib/patients/patient-schemas";
import { PatientNotFoundError } from "@/lib/patients/patient-service";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

function handleAllergiesRouteError(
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
    error instanceof AllergyNotFoundError ||
    error instanceof ClinicalValidationError
  ) {
    return jsonResponse(
      { error: { code: error.code, message: error.userMessagePtBr } },
      error.statusCode,
    );
  }

  logger.error("Unhandled error in patients/[id]/allergies API route", {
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

interface PatientAllergiesRouteContext {
  readonly params: Promise<{ readonly id: string }>;
}

export async function GET(
  request: NextRequest,
  context: PatientAllergiesRouteContext,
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
    const allergies = await listPatientAllergies(actor, patientId, clientMeta);
    const patientReported = await listPendingAllergyReports(actor, patientId, clientMeta);

    return jsonResponse({ data: allergies, patientReported }, 200);
  } catch (error: unknown) {
    return handleAllergiesRouteError(
      error,
      "GET /api/v1/patients/[id]/allergies",
      actor.userId,
    );
  }
}

export async function POST(
  request: NextRequest,
  context: PatientAllergiesRouteContext,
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
    const parsedInput = createAllergySchema.parse(body);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const created = await createPatientAllergy(actor, patientId, parsedInput, clientMeta);

    return jsonResponse({ data: created }, 201);
  } catch (error: unknown) {
    return handleAllergiesRouteError(
      error,
      "POST /api/v1/patients/[id]/allergies",
      actor.userId,
    );
  }
}

export async function PATCH(
  request: NextRequest,
  context: PatientAllergiesRouteContext,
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
    const parsedBody = patchAllergyBodySchema.parse(body);
    const targetAllergyId = parsedBody.id ?? parsedBody.allergyId;
    if (targetAllergyId === undefined) {
      throw new ClinicalValidationError("Identificador da alergia é obrigatório.");
    }

    const updatePayload = updateAllergySchema.parse({
      category: parsedBody.category,
      substance: parsedBody.substance,
      reaction: parsedBody.reaction,
      severity: parsedBody.severity,
      status: parsedBody.status,
    });

    const clientMeta = extractRequestClientMetadata(request.headers);
    const updated = await updatePatientAllergy(
      actor,
      patientId,
      targetAllergyId,
      updatePayload,
      clientMeta,
    );

    return jsonResponse({ data: updated }, 200);
  } catch (error: unknown) {
    return handleAllergiesRouteError(
      error,
      "PATCH /api/v1/patients/[id]/allergies",
      actor.userId,
    );
  }
}
