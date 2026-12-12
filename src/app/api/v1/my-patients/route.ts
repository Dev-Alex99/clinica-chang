import type { NextRequest, NextResponse } from "next/server";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { homeJsonResponse } from "@/lib/home/home-http";
import { apiHandler } from "@/lib/http/api-handler";
import { listMyPatients } from "@/lib/patients/my-patients-service";

/**
 * `GET`: "Meus pacientes" (spec 07, ticket 01), the patients the professional attended, latest
 * first. Query: `period` (7, 30 or 90 days), `q` (name), `limit`, `offset`. Audited.
 */
export const GET = apiHandler(
  "GET /api/v1/my-patients",
  async (request: NextRequest): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }
    const { actor, scope } = tenant;
    const rawQuery: Record<string, string> = {};
    request.nextUrl.searchParams.forEach((value, key) => {
      rawQuery[key] = value;
    });
    const page = await listMyPatients(
      scope,
      actor,
      rawQuery,
      extractRequestClientMetadata(request.headers),
    );
    return homeJsonResponse(
      {
        data: page.items.map((item) => ({ ...item, lastVisitAt: item.lastVisitAt.toISOString() })),
        domain: page.domain,
        pagination: { total: page.total, limit: page.limit, offset: page.offset },
      },
      200,
    );
  },
);
