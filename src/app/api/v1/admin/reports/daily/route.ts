import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { z } from "zod";
import {
  dailyReportOptionsSchema,
  exportDailyOperationalReportCsv,
  getDailyOperationalReport,
} from "@/lib/admin/reports-service";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import { apiHandler } from "@/lib/http/api-handler";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

const dailyReportQuerySchema = dailyReportOptionsSchema.extend({
  format: z.enum(["json", "csv"]).default("json"),
});

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

export const GET = apiHandler(
  "GET /api/v1/admin/reports/daily",
  async (request: NextRequest): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }
    const { actor, scope } = tenant;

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
  },
  { validationMessage: "Parâmetros de relatório inválidos." },
);
