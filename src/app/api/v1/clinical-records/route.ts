import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { ZodError } from "zod";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { ChartAccessReasonRequiredError } from "@/lib/clinical/chart-access";
import { AuthorizationError } from "@/lib/auth/rbac";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import {
  createClinicalRecordSchema,
  listClinicalRecordsQuerySchema,
} from "@/lib/clinical/clinical-schemas";
import {
  ClinicalRecordImmutableError,
  ClinicalRecordNotFoundError,
  ClinicalValidationError,
  createClinicalRecord,
  listClinicalRecords,
} from "@/lib/clinical/clinical-service";
import { EncounterNotFoundError } from "@/lib/encounters/encounter-service";
import { logger } from "@/lib/logger";
import { PatientNotFoundError } from "@/lib/patients/patient-service";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

function handleClinicalRecordsRouteError(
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
    error instanceof ChartAccessReasonRequiredError ||
    error instanceof PatientNotFoundError ||
    error instanceof EncounterNotFoundError ||
    error instanceof ClinicalRecordImmutableError ||
    error instanceof ClinicalValidationError
  ) {
    return jsonResponse(
      { error: { code: error.code, message: error.userMessagePtBr } },
      error.statusCode,
    );
  }

  logger.error("Unhandled error in clinical-records API route", {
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
  const tenant = await requireTenantContext(request);
  if (!tenant.ok) {
    return tenant.response;
  }
  const { actor, scope } = tenant;

  try {
    const rawQuery: Record<string, string> = {};
    request.nextUrl.searchParams.forEach((value, key) => {
      rawQuery[key] = value;
    });

    const parsedQuery = listClinicalRecordsQuerySchema.parse(rawQuery);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const records = await listClinicalRecords(scope, actor, parsedQuery, clientMeta);

    return jsonResponse({ data: records }, 200);
  } catch (error: unknown) {
    return handleClinicalRecordsRouteError(
      error,
      "GET /api/v1/clinical-records",
      actor.userId,
    );
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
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

  try {
    const parsedInput = createClinicalRecordSchema.parse(body);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const created = await createClinicalRecord(scope, actor, parsedInput, clientMeta);

    return jsonResponse({ data: created }, 201);
  } catch (error: unknown) {
    return handleClinicalRecordsRouteError(
      error,
      "POST /api/v1/clinical-records",
      actor.userId,
    );
  }
}
