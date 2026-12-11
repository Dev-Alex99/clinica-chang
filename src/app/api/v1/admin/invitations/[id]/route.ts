import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import { revokeInvitation } from "@/lib/invitations/invitation-admin";
import { apiHandler } from "@/lib/http/api-handler";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

interface RouteContext {
  readonly params: Promise<{ readonly id: string }>;
}

/** ADMIN only: revokes a pending invitation of the active clinic; its code stops working. */
export const DELETE = apiHandler(
  "DELETE /api/v1/admin/invitations/[id]",
  async (request: NextRequest, context: RouteContext): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }
    const { actor, scope } = tenant;
    const { id } = await context.params;

    await revokeInvitation(scope, actor, id, extractRequestClientMetadata(request.headers));
    return new NextResponse(null, { status: 204, headers: NO_STORE_HEADERS });
  },
);
