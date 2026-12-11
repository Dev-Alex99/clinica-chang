import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { getClinicCatalog } from "@/lib/appointments/clinic-catalog";
import { apiHandler } from "@/lib/http/api-handler";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

export const GET = apiHandler(
  "GET /api/v1/clinic/catalog",
  async (request: NextRequest): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }
    const { actor, scope } = tenant;

    const catalog = await getClinicCatalog(scope, actor);
    return NextResponse.json({ data: catalog }, { status: 200, headers: NO_STORE_HEADERS });
  },
);
