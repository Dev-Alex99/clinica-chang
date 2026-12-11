import type { NextRequest, NextResponse } from "next/server";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { homeJsonResponse, homeRouteErrorResponse } from "@/lib/home/home-http";
import { getProfessionalAgenda, professionalAgendaQuerySchema } from "@/lib/home/professional-agenda-service";

/** `GET ?range=TODAY|WEEK`: the professional's own appointments in the clinic day or week. */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const tenant = await requireTenantContext(request);
  if (!tenant.ok) {
    return tenant.response;
  }
  const { actor, scope } = tenant;
  try {
    const query = professionalAgendaQuerySchema.parse({ range: request.nextUrl.searchParams.get("range") ?? "TODAY" });
    return homeJsonResponse({ data: await getProfessionalAgenda(scope, actor, query) }, 200);
  } catch (error: unknown) {
    return homeRouteErrorResponse(error, "GET /api/v1/agenda", actor.userId);
  }
}
