import type { NextRequest, NextResponse } from "next/server";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { homeJsonResponse, homeRouteErrorResponse } from "@/lib/home/home-http";
import { getProfessionalInbox } from "@/lib/home/professional-inbox-service";

/** `GET`: the professional's inbox (spec 03, D6), metadata only, audited. */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const tenant = await requireTenantContext(request);
  if (!tenant.ok) {
    return tenant.response;
  }
  const { actor, scope } = tenant;
  try {
    const inbox = await getProfessionalInbox(scope, actor, extractRequestClientMetadata(request.headers));
    return homeJsonResponse({ data: inbox }, 200);
  } catch (error: unknown) {
    return homeRouteErrorResponse(error, "GET /api/v1/inbox", actor.userId);
  }
}
