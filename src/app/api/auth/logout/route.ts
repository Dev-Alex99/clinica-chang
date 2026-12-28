import { cookies } from "next/headers";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { getPlatformDb, platformTransaction } from "@/db";
import { recordPlatformAuditEvent } from "@/lib/audit/audit-service";
import {
  SESSION_COOKIE_NAME,
  extractRequestClientMetadata,
  getClearSessionCookieOptions,
  resolveSessionContext,
  revokeSession,
} from "@/lib/auth/session";
import { logger } from "@/lib/logger";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

export async function POST(request: NextRequest) {
  const { ipAddress, userAgent } = extractRequestClientMetadata(request.headers);

  try {
    const cookieStore = await cookies();
    const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;

    if (token !== undefined && token.trim().length > 0) {
      // Attribute the logout even when the session still owes a password change, terms acceptance or MFA enrollment.
      const session = await resolveSessionContext(token, {
        includeLocked: true,
        includePendingPasswordChange: true,
        includePendingTermsAcceptance: true,
        includePendingMfaEnrollment: true,
      });
      const actor =
        session.kind === "UNAUTHENTICATED"
          ? null
          : {
              userId: session.identity.userId,
              roles: session.kind === "NO_CLINIC" ? [] : session.actor.roles,
            };
      await platformTransaction(getPlatformDb(), async (tx) => {
        const revoked = await revokeSession(token, tx);
        await recordPlatformAuditEvent(tx, {
          actorId: actor?.userId ?? null,
          actorRole: actor?.roles[0] ?? null,
          action: "LOGOUT",
          resourceType: "session",
          ipAddress,
          userAgent,
          metadata: { revoked },
        });
      });
    }

    const response = NextResponse.json({ ok: true }, { status: 200, headers: NO_STORE_HEADERS });

    response.cookies.set(SESSION_COOKIE_NAME, "", getClearSessionCookieOptions());

    return response;
  } catch (error: unknown) {
    logger.error("Unexpected error during logout", {
      errorName: error instanceof Error ? error.name : "UnknownError",
    });

    return NextResponse.json(
      { error: "Erro interno ao encerrar sessão." },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }
}
