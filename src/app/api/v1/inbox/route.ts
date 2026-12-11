import type { NextRequest, NextResponse } from "next/server";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { homeJsonResponse } from "@/lib/home/home-http";
import { getProfessionalInbox } from "@/lib/home/professional-inbox-service";
import { apiHandler } from "@/lib/http/api-handler";

/** `GET`: the professional's inbox (spec 03, D6), metadata only, audited. */
export const GET = apiHandler(
  "GET /api/v1/inbox",
  async (request: NextRequest): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }
    const { actor, scope } = tenant;
    const inbox = await getProfessionalInbox(
      scope,
      actor,
      extractRequestClientMetadata(request.headers),
    );
    return homeJsonResponse({ data: inbox }, 200);
  },
);
