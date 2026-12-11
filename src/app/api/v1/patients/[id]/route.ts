import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { ZodError } from "zod";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { AuthorizationError } from "@/lib/auth/rbac";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import { patientIdParamSchema, updatePatientSchema } from "@/lib/patients/patient-schemas";
import {
  DuplicatePatientError,
  getPatientById,
  updatePatient,
} from "@/lib/patients/patient-service";
import { apiHandler } from "@/lib/http/api-handler";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

function handlePatientDetailRouteError(error: unknown): NextResponse | undefined {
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

  return undefined;
}

interface PatientRouteContext {
  readonly params: Promise<{ readonly id: string }>;
}

export const GET = apiHandler(
  "GET /api/v1/patients/[id]",
  async (request: NextRequest, context: PatientRouteContext): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }
    const { actor, scope } = tenant;

    const { id } = await context.params;
    const patientId = patientIdParamSchema.parse(id);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const patient = await getPatientById(scope, actor, patientId, clientMeta);

    return jsonResponse({ data: patient }, 200);
  },
  { mapError: handlePatientDetailRouteError },
);

export const PATCH = apiHandler(
  "PATCH /api/v1/patients/[id]",
  async (request: NextRequest, context: PatientRouteContext): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }
    const { actor, scope } = tenant;

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return jsonResponse(
        { error: { code: "INVALID_JSON", message: "Corpo da requisição inválido." } },
        400,
      );
    }

    const { id } = await context.params;
    const patientId = patientIdParamSchema.parse(id);
    const parsedInput = updatePatientSchema.parse(body);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const updated = await updatePatient(scope, actor, patientId, parsedInput, clientMeta);

    return jsonResponse({ data: updated }, 200);
  },
  { mapError: handlePatientDetailRouteError },
);
