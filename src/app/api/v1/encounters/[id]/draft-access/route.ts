import type { NextRequest, NextResponse } from "next/server";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { homeJsonResponse, homeRouteErrorResponse } from "@/lib/home/home-http";
import { openOwnDraftForCompletion } from "@/lib/home/unsigned-draft-access";

interface DraftAccessRouteContext {
  readonly params: Promise<{ readonly id: string }>;
}

/**
 * `POST`: "Abrir" on an unsigned draft of the inbox. For the professional's own draft it records
 * the access to finish it; it returns the patient whose chart is open.
 */
export async function POST(request: NextRequest, context: DraftAccessRouteContext): Promise<NextResponse> {
  const tenant = await requireTenantContext(request);
  if (!tenant.ok) {
    return tenant.response;
  }
  const { actor, scope } = tenant;
  try {
    const { id } = await context.params;
    const access = await openOwnDraftForCompletion(scope, actor, id, extractRequestClientMetadata(request.headers));
    return homeJsonResponse({ data: access }, 200);
  } catch (error: unknown) {
    return homeRouteErrorResponse(error, "POST /api/v1/encounters/[id]/draft-access", actor.userId);
  }
}
