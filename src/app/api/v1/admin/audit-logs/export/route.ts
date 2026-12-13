import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { auditLogFiltersSchema } from "@/lib/admin/audit-console-service";
import { exportAuditLogsCsv } from "@/lib/admin/audit-log-export";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import { apiHandler } from "@/lib/http/api-handler";

/** The console's filters as a CSV of every matching event, ungrouped (09/04). */
export const GET = apiHandler(
  "GET /api/v1/admin/audit-logs/export",
  async (request: NextRequest): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }
    const { actor, scope } = tenant;

    const rawQuery: Record<string, string> = {};
    request.nextUrl.searchParams.forEach((value, key) => {
      if (value.length > 0) rawQuery[key] = value;
    });
    const filters = auditLogFiltersSchema.parse(rawQuery);

    const { csv, filename } = await exportAuditLogsCsv(
      scope,
      actor,
      filters,
      extractRequestClientMetadata(request.headers),
    );

    return new NextResponse(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-store",
      },
    });
  },
  { validationMessage: "Parâmetros de filtro de auditoria inválidos." },
);
