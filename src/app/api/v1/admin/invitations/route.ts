import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { listPendingInvitations } from "@/lib/invitations/invitation-admin";
import { apiHandler } from "@/lib/http/api-handler";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

/** ADMIN only: the active clinic's invitations not yet accepted, with the email masked. */
export const GET = apiHandler(
  "GET /api/v1/admin/invitations",
  async (request: NextRequest): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }
    const { actor, scope } = tenant;

    const invitations = await listPendingInvitations(scope, actor);
    return NextResponse.json({ invitations }, { status: 200, headers: NO_STORE_HEADERS });
  },
);
