import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { ZodError } from "zod";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { AuthorizationError } from "@/lib/auth/rbac";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import { ChartAccessReasonRequiredError } from "@/lib/clinical/chart-access";
import { logger } from "@/lib/logger";
import { PatientNotFoundError } from "@/lib/patients/patient-service";
import {
  createPsychologyRecordSchema,
  psychologyPatientIdParamSchema,
} from "@/lib/psychology/psychology-schemas";
import {
  createPsychologyRecord,
  listPatientPsychologyRecords,
  PsychologyEncounterNotFoundError,
  PsychologyRecordConflictError,
  PsychologyRecordImmutableError,
  PsychologyRecordNotFoundError,
} from "@/lib/psychology/psychology-service";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

function handlePsychologyRouteError(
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
    error instanceof PsychologyRecordNotFoundError ||
    error instanceof ChartAccessReasonRequiredError ||
    error instanceof PatientNotFoundError ||
    error instanceof PsychologyEncounterNotFoundError ||
    error instanceof PsychologyRecordImmutableError ||
    error instanceof PsychologyRecordConflictError
  ) {
    return jsonResponse(
      { error: { code: error.code, message: error.userMessagePtBr } },
      error.statusCode,
    );
  }

  logger.error("Unhandled error in patient psychology records API route", {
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

interface PatientPsychologyRouteContext {
  readonly params: Promise<{ readonly id: string }>;
}

export async function GET(
  request: NextRequest,
  context: PatientPsychologyRouteContext,
): Promise<NextResponse> {
  const tenant = await requireTenantContext(request);
  if (!tenant.ok) {
    return tenant.response;
  }
  const { actor, scope } = tenant;

  try {
    const { id } = await context.params;
    const patientId = psychologyPatientIdParamSchema.parse(id);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const records = await listPatientPsychologyRecords(scope, actor, patientId, clientMeta);

    return jsonResponse({ data: records }, 200);
  } catch (error: unknown) {
    return handlePsychologyRouteError(
      error,
      "GET /api/v1/patients/[id]/psychology-records",
      actor.userId,
    );
  }
}

export async function POST(
  request: NextRequest,
  context: PatientPsychologyRouteContext,
): Promise<NextResponse> {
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
    const { id } = await context.params;
    const patientId = psychologyPatientIdParamSchema.parse(id);
    const parsedInput = createPsychologyRecordSchema.parse(body);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const created = await createPsychologyRecord(scope, actor, patientId, parsedInput, clientMeta);

    return jsonResponse({ data: created }, 201);
  } catch (error: unknown) {
    return handlePsychologyRouteError(
      error,
      "POST /api/v1/patients/[id]/psychology-records",
      actor.userId,
    );
  }
}
