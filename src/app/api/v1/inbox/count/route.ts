import type { NextRequest, NextResponse } from "next/server";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { homeJsonResponse, homeRouteErrorResponse } from "@/lib/home/home-http";
import { countProfessionalInbox } from "@/lib/home/professional-inbox-service";

/** `GET`: the inbox counts for the navigation badge; no patient data, so no read to audit. */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const tenant = await requireTenantContext(request);
  if (!tenant.ok) {
    return tenant.response;
  }
  const { actor, scope } = tenant;
  try {
    return homeJsonResponse({ data: await countProfessionalInbox(scope, actor) }, 200);
  } catch (error: unknown) {
    return homeRouteErrorResponse(error, "GET /api/v1/inbox/count", actor.userId);
  }
}
