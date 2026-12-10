import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { z, ZodError } from "zod";
import {
  dailyReportOptionsSchema,
  exportDailyOperationalReportCsv,
  getDailyOperationalReport,
} from "@/lib/admin/reports-service";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { AuthorizationError } from "@/lib/auth/rbac";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import { logger } from "@/lib/logger";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

const dailyReportQuerySchema = dailyReportOptionsSchema.extend({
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

    const parsed = dailyReportQuerySchema.parse({
      date: rawDate !== null && rawDate.length > 0 ? rawDate : undefined,
      format: rawFormat !== null && rawFormat.length > 0 ? rawFormat : undefined,
    });

    const reportOptions = parsed.date !== undefined ? { date: parsed.date } : {};

    if (parsed.format === "csv") {
      const clientMeta = extractRequestClientMetadata(request.headers);
      const { csv, filename } = await exportDailyOperationalReportCsv(
        scope,
        actor,
        reportOptions,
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

    const report = await getDailyOperationalReport(scope, actor, reportOptions);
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
            message: "Parâmetros de relatório inválidos.",
            details: error.issues.map((issue) => ({
              path: issue.path.join("."),
              message: issue.message,
            })),
          },
        },
        422,
      );
    }

    logger.error("Unhandled error in admin daily report API route", {
      route: "GET /api/v1/admin/reports/daily",
      actorId: actor.userId,
      errorName: error instanceof Error ? error.name : "UnknownError",
    });

    return jsonResponse(
      {
        error: {
          code: "INTERNAL_ERROR",
          message: "Erro interno ao gerar o relatório operacional diário.",
        },
      },
      500,
    );
  }
}
