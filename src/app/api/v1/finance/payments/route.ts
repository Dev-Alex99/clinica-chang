import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { z, ZodError } from "zod";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { AuthorizationError } from "@/lib/auth/rbac";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import {
  createPayment,
  exportDailyCashflowCsv,
  listDailyPayments,
} from "@/lib/finance/finance-service";
import {
  createPaymentSchema,
  dailyPaymentsFilterSchema,
  FinanceConflictError,
  FinanceNotFoundError,
} from "@/lib/finance/finance-schemas";
import { logger } from "@/lib/logger";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

const dailyPaymentsQuerySchema = dailyPaymentsFilterSchema.extend({
  format: z.enum(["json", "csv"]).default("json"),
});

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const tenant = await requireTenantContext(request);
  if (!tenant.ok) {
    return tenant.response;
  }
  const { actor, scope } = tenant;

  try {
    const { searchParams } = new URL(request.url);
    const rawDate = searchParams.get("date");
    const rawFormat = searchParams.get("format");

    const parsed = dailyPaymentsQuerySchema.parse({
      date: rawDate !== null && rawDate.length > 0 ? rawDate : undefined,
      format: rawFormat !== null && rawFormat.length > 0 ? rawFormat : undefined,
    });

    const filterOptions = parsed.date !== undefined ? { date: parsed.date } : {};

    if (parsed.format === "csv") {
      const clientMeta = extractRequestClientMetadata(request.headers);
      const { csv, filename } = await exportDailyCashflowCsv(
        scope,
        actor,
        filterOptions,
        clientMeta,
      );

      return new NextResponse(csv, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="${filename}"`,
          "Cache-Control": "no-store",
        },
      });
    }

    const report = await listDailyPayments(scope, actor, filterOptions);
    return jsonResponse({ data: report }, 200);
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
            message: "Parâmetros de consulta de pagamentos inválidos.",
            details: error.issues.map((issue) => ({
              path: issue.path.join("."),
              message: issue.message,
            })),
          },
        },
        422,
      );
    }

    logger.error("Unhandled error in finance payments GET route", {
      route: "GET /api/v1/finance/payments",
      actorId: actor.userId,
      errorName: error instanceof Error ? error.name : "UnknownError",
    });

    return jsonResponse(
      {
        error: {
          code: "INTERNAL_ERROR",
          message: "Erro interno ao consultar o caixa diário.",
        },
      },
      500,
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
      { error: { code: "INVALID_JSON", message: "Corpo da requisição JSON inválido." } },
      400,
    );
  }

  try {
    const parsed = createPaymentSchema.parse(body);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const created = await createPayment(scope, actor, parsed, clientMeta);
    return jsonResponse({ data: created }, 201);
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
            message: "Dados de pagamento inválidos.",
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

    logger.error("Unhandled error in finance payments POST route", {
      route: "POST /api/v1/finance/payments",
      actorId: actor.userId,
      errorName: error instanceof Error ? error.name : "UnknownError",
    });

    return jsonResponse(
      {
        error: {
          code: "INTERNAL_ERROR",
          message: "Erro interno ao registrar o pagamento.",
        },
      },
      500,
    );
  }
}
