import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { apiHandler } from "@/lib/http/api-handler";
import { listOwnImmunotherapyObservations } from "@/lib/immunotherapy/immunotherapy-observations-service";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

/** `GET`: the doses the doctor applied today whose reaction is still to be recorded. */
export const GET = apiHandler(
  "GET /api/v1/immunotherapy/observations",
  async (request: NextRequest): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }
    const observations = await listOwnImmunotherapyObservations(tenant.scope, tenant.actor);
    return jsonResponse({ data: observations }, 200);
  },
);
