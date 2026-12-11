import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { AuthorizationError } from "@/lib/auth/rbac";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import { InvitationNotFoundError, revokeInvitation } from "@/lib/invitations/invitation-admin";
import { logger } from "@/lib/logger";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

interface RouteContext {
  readonly params: Promise<{ readonly id: string }>;
}

/** ADMIN only: revokes a pending invitation of the active clinic; its code stops working. */
export async function DELETE(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  const tenant = await requireTenantContext(request);
  if (!tenant.ok) {
    return tenant.response;
  }
  const { actor, scope } = tenant;
  const { id } = await context.params;

  try {
    await revokeInvitation(scope, actor, id, extractRequestClientMetadata(request.headers));
    return new NextResponse(null, { status: 204, headers: NO_STORE_HEADERS });
  } catch (error: unknown) {
    if (error instanceof AuthorizationError || error instanceof InvitationNotFoundError) {
      return NextResponse.json(
        { error: { code: error.code, message: error.userMessagePtBr } },
        { status: error.statusCode, headers: NO_STORE_HEADERS },
      );
    }
    logger.error("Unhandled error in admin invitation revocation API route", {
      route: "DELETE /api/v1/admin/invitations/[id]",
      actorId: actor.userId,
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
    return NextResponse.json(
      { error: { code: "INTERNAL_ERROR", message: "Erro interno ao revogar o convite." } },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }
}
