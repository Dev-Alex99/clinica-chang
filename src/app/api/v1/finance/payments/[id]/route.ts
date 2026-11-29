import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { ZodError } from "zod";
import { AuthorizationError } from "@/lib/auth/rbac";
import { extractRequestClientMetadata, getCurrentActor } from "@/lib/auth/session";
import {
  cancelPayment,
  cancelPaymentSchema,
  FinanceConflictError,
  FinanceNotFoundError,
  paymentIdParamSchema,
} from "@/lib/finance/finance-service";
import { logger } from "@/lib/logger";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

interface PaymentRouteContext {
  readonly params: Promise<{ readonly id: string }>;
}

export async function PATCH(
  request: NextRequest,
  context: PaymentRouteContext,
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
      { error: { code: "INVALID_JSON", message: "Corpo da requisição JSON inválido." } },
      400,
    );
  }

  try {
    const { id } = await context.params;
    const paymentId = paymentIdParamSchema.parse(id);
    const parsed = cancelPaymentSchema.parse(body);
    const clientMeta = extractRequestClientMetadata(request.headers);

    const cancelled = await cancelPayment(actor, paymentId, parsed, clientMeta);
    return jsonResponse({ data: cancelled }, 200);
  } catch (error: unknown) {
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
            message: "Dados para cancelamento de pagamento inválidos.",
            details: error.issues.map((issue) => ({
              path: issue.path.join("."),
              message: issue.message,
            })),
          },
        },
        422,
      );
    }

    if (error instanceof FinanceNotFoundError || error instanceof FinanceConflictError) {
      return jsonResponse(
        { error: { code: error.code, message: error.userMessagePtBr } },
        error.statusCode,
      );
    }

    logger.error("Unhandled error in finance payment PATCH route", {
      route: "PATCH /api/v1/finance/payments/[id]",
      actorId: actor.userId,
      errorName: error instanceof Error ? error.name : "UnknownError",
    });

    return jsonResponse(
      {
        error: {
          code: "INTERNAL_ERROR",
          message: "Erro interno ao cancelar o pagamento.",
        },
      },
      500,
    );
  }
}
