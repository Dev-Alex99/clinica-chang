import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { ZodError } from "zod";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { AuthorizationError } from "@/lib/auth/rbac";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import { ClinicalValidationError } from "@/lib/clinical/clinical-service";
import {
  examOrderIdParamSchema,
  ExamOrderNotFoundError,
  updateExamOrder,
  updateExamOrderSchema,
} from "@/lib/clinical/exam-orders-service";
import { logger } from "@/lib/logger";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

function handleExamOrderByIdRouteError(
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

  if (error instanceof ExamOrderNotFoundError || error instanceof ClinicalValidationError) {
    return jsonResponse(
      { error: { code: error.code, message: error.userMessagePtBr } },
      error.statusCode,
    );
  }

  logger.error("Unhandled error in exam-orders/[id] API route", {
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

interface ExamOrderByIdRouteContext {
  readonly params: Promise<{ readonly id: string }>;
}

export async function PATCH(
  request: NextRequest,
  context: ExamOrderByIdRouteContext,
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
    const examOrderId = examOrderIdParamSchema.parse(id);
    const parsedInput = updateExamOrderSchema.parse(body);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const updated = await updateExamOrder(scope, actor, examOrderId, parsedInput, clientMeta);

    return jsonResponse({ data: updated }, 200);
  } catch (error: unknown) {
    return handleExamOrderByIdRouteError(
      error,
      "PATCH /api/v1/exam-orders/[id]",
      actor.userId,
    );
  }
}
