import type { NextRequest, NextResponse } from "next/server";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { homeJsonResponse } from "@/lib/home/home-http";
import {
  getProfessionalAgenda,
  professionalAgendaQuerySchema,
} from "@/lib/home/professional-agenda-service";
import { apiHandler } from "@/lib/http/api-handler";

/** `GET ?range=TODAY|WEEK`: the professional's own appointments in the clinic day or week. */
export const GET = apiHandler(
  "GET /api/v1/agenda",
  async (request: NextRequest): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }
    const { actor, scope } = tenant;
    const query = professionalAgendaQuerySchema.parse({
      range: request.nextUrl.searchParams.get("range") ?? "TODAY",
    });
    return homeJsonResponse({ data: await getProfessionalAgenda(scope, actor, query) }, 200);
  },
);
