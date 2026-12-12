import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { ZodError } from "zod";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { AuthorizationError } from "@/lib/auth/rbac";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import { createPatientSchema, searchPatientsQuerySchema } from "@/lib/patients/patient-schemas";
import { createPatient, DuplicatePatientError } from "@/lib/patients/patient-service";
import { searchPatients } from "@/lib/patients/patient-search";
import { apiHandler } from "@/lib/http/api-handler";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

function handlePatientRouteError(error: unknown): NextResponse | undefined {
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

export const GET = apiHandler(
  "GET /api/v1/patients",
  async (request: NextRequest): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }
    const { actor, scope } = tenant;

    const rawQuery: Record<string, string> = {};
    request.nextUrl.searchParams.forEach((value, key) => {
      rawQuery[key] = value;
    });

    const parsedQuery = searchPatientsQuerySchema.parse(rawQuery);
    const result = await searchPatients(
      scope,
      actor,
      parsedQuery,
      extractRequestClientMetadata(request.headers),
    );

    return jsonResponse(
      {
        data: result.items,
        pagination: {
          total: result.total,
          limit: result.limit,
          offset: result.offset,
        },
      },
      200,
    );
  },
  { mapError: handlePatientRouteError },
);

export const POST = apiHandler(
  "POST /api/v1/patients",
  async (request: NextRequest): Promise<NextResponse> => {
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

    const parsedInput = createPatientSchema.parse(body);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const created = await createPatient(scope, actor, parsedInput, clientMeta);

    return jsonResponse({ data: created }, 201);
  },
  { mapError: handlePatientRouteError },
);
