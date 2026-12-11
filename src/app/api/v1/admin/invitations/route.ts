import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { AuthorizationError } from "@/lib/auth/rbac";
import { listPendingInvitations } from "@/lib/invitations/invitation-admin";
import { logger } from "@/lib/logger";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

/** ADMIN only: the active clinic's invitations not yet accepted, with the email masked. */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const tenant = await requireTenantContext(request);
  if (!tenant.ok) {
    return tenant.response;
  }
  const { actor, scope } = tenant;

  try {
    const invitations = await listPendingInvitations(scope, actor);
    return NextResponse.json({ invitations }, { status: 200, headers: NO_STORE_HEADERS });
  } catch (error: unknown) {
    if (error instanceof AuthorizationError) {
      return NextResponse.json(
        { error: { code: error.code, message: error.userMessagePtBr } },
        { status: error.statusCode, headers: NO_STORE_HEADERS },
      );
    }
    logger.error("Unhandled error in admin invitations API route", {
      route: "GET /api/v1/admin/invitations",
      actorId: actor.userId,
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
    return NextResponse.json(
      { error: { code: "INTERNAL_ERROR", message: "Erro interno ao carregar os convites." } },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }
}
