import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import {
  createPayment,
  exportDailyCashflowCsv,
  listDailyPayments,
} from "@/lib/finance/finance-service";
import { createPaymentSchema, dailyPaymentsFilterSchema } from "@/lib/finance/finance-schemas";
import { apiHandler } from "@/lib/http/api-handler";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

const dailyPaymentsQuerySchema = dailyPaymentsFilterSchema.extend({
  format: z.enum(["json", "csv"]).default("json"),
});

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

export const GET = apiHandler(
  "GET /api/v1/finance/payments",
  async (request: NextRequest): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }
    const { actor, scope } = tenant;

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
  },
  { validationMessage: "Parâmetros de consulta de pagamentos inválidos." },
);

export const POST = apiHandler(
  "POST /api/v1/finance/payments",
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
        { error: { code: "INVALID_JSON", message: "Corpo da requisição JSON inválido." } },
        400,
      );
    }

    const parsed = createPaymentSchema.parse(body);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const created = await createPayment(scope, actor, parsed, clientMeta);
    return jsonResponse({ data: created }, 201);
  },
  { validationMessage: "Dados de pagamento inválidos." },
);
