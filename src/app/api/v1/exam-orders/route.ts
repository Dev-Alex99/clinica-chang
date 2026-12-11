import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { ZodError } from "zod";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { AuthorizationError } from "@/lib/auth/rbac";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import { ChartAccessReasonRequiredError } from "@/lib/clinical/chart-access";
import { ClinicalValidationError } from "@/lib/clinical/clinical-service";
import {
  createExamOrder,
  createExamOrderSchema,
  ExamOrderNotFoundError,
  listExamOrders,
  listExamOrdersQuerySchema,
} from "@/lib/clinical/exam-orders-service";
import { logger } from "@/lib/logger";
import { PatientNotFoundError } from "@/lib/patients/patient-service";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

function handleExamOrdersRouteError(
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
    error instanceof ChartAccessReasonRequiredError ||
    error instanceof ExamOrderNotFoundError ||
    error instanceof ClinicalValidationError
  ) {
    return jsonResponse(
      { error: { code: error.code, message: error.userMessagePtBr } },
      error.statusCode,
    );
  }

  logger.error("Unhandled error in exam-orders API route", {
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
    const searchParams = request.nextUrl.searchParams;
    const rawStatus = searchParams.get("status");
    const parsedQuery = listExamOrdersQuerySchema.parse({
      patientId: searchParams.get("patientId") ?? "",
      ...(rawStatus !== null && rawStatus.trim().length > 0 ? { status: rawStatus.trim() } : {}),
    });

    const clientMeta = extractRequestClientMetadata(request.headers);
    const orders = await listExamOrders(scope, actor, parsedQuery, clientMeta);

    return jsonResponse({ data: orders }, 200);
  } catch (error: unknown) {
    return handleExamOrdersRouteError(error, "GET /api/v1/exam-orders", actor.userId);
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
    const parsedInput = createExamOrderSchema.parse(body);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const created = await createExamOrder(scope, actor, parsedInput, clientMeta);

    return jsonResponse({ data: created }, 201);
  } catch (error: unknown) {
    return handleExamOrdersRouteError(error, "POST /api/v1/exam-orders", actor.userId);
  }
}
