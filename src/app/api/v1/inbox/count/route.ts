import type { NextRequest, NextResponse } from "next/server";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { homeJsonResponse } from "@/lib/home/home-http";
import { countProfessionalInbox } from "@/lib/home/professional-inbox-service";
import { apiHandler } from "@/lib/http/api-handler";

/** `GET`: the inbox counts for the navigation badge; no patient data, so no read to audit. */
export const GET = apiHandler(
  "GET /api/v1/inbox/count",
  async (request: NextRequest): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }
    const { actor, scope } = tenant;
    return homeJsonResponse({ data: await countProfessionalInbox(scope, actor) }, 200);
  },
);
