import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { ZodError } from "zod";
import { AuthorizationError } from "@/lib/auth/rbac";
import { extractRequestClientMetadata, getCurrentActor } from "@/lib/auth/session";
import { ClinicalValidationError } from "@/lib/clinical/clinical-service";
import {
  createMedicationSchema,
  createPatientMedication,
  listPatientMedications,
  MedicationNotFoundError,
  patchMedicationSchema,
  updatePatientMedication,
} from "@/lib/clinical/medications-service";
import { logger } from "@/lib/logger";
import { patientIdParamSchema } from "@/lib/patients/patient-schemas";
import { PatientNotFoundError } from "@/lib/patients/patient-service";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

function handleMedicationsRouteError(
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
    error instanceof MedicationNotFoundError ||
    error instanceof ClinicalValidationError
  ) {
    return jsonResponse(
      { error: { code: error.code, message: error.userMessagePtBr } },
      error.statusCode,
    );
  }

  logger.error("Unhandled error in patients/[id]/medications API route", {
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

interface PatientMedicationsRouteContext {
  readonly params: Promise<{ readonly id: string }>;
}

export async function GET(
  request: NextRequest,
  context: PatientMedicationsRouteContext,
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
    const medications = await listPatientMedications(actor, patientId, clientMeta);

    return jsonResponse({ data: medications }, 200);
  } catch (error: unknown) {
    return handleMedicationsRouteError(
      error,
      "GET /api/v1/patients/[id]/medications",
      actor.userId,
    );
  }
}

export async function POST(
  request: NextRequest,
  context: PatientMedicationsRouteContext,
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
    const parsedInput = createMedicationSchema.parse(body);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const created = await createPatientMedication(actor, patientId, parsedInput, clientMeta);

    return jsonResponse({ data: created }, 201);
  } catch (error: unknown) {
    return handleMedicationsRouteError(
      error,
      "POST /api/v1/patients/[id]/medications",
      actor.userId,
    );
  }
}

export async function PATCH(
  request: NextRequest,
  context: PatientMedicationsRouteContext,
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
    const parsedInput = patchMedicationSchema.parse(body);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const updated = await updatePatientMedication(actor, patientId, parsedInput, clientMeta);

    return jsonResponse({ data: updated }, 200);
  } catch (error: unknown) {
    return handleMedicationsRouteError(
      error,
      "PATCH /api/v1/patients/[id]/medications",
      actor.userId,
    );
  }
}
