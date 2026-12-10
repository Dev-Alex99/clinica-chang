import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { isClinicMember } from "@/lib/admin/users-service";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { mfaRetryHeaders } from "@/lib/auth/mfa/mfa-http";
import { MfaError, mfaCodeSchema, resetUserMfa } from "@/lib/auth/mfa/mfa-service";
import { AuthorizationError } from "@/lib/auth/rbac";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import { logger } from "@/lib/logger";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

function jsonResponse(
  body: unknown,
  status: number,
  headers: Readonly<Record<string, string>> = {},
): NextResponse {
  return NextResponse.json(body, { status, headers: { ...NO_STORE_HEADERS, ...headers } });
}

interface RouteContext {
  readonly params: Promise<{ readonly id: string }>;
}

/** ADMIN only: clears another user's second factor after the admin proves their own TOTP. */
export async function POST(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  const tenant = await requireTenantContext(request);
  if (!tenant.ok) {
    return tenant.response;
  }
  const { actor, scope } = tenant;

  const { id } = await context.params;
  // Only a member of the active clinic: a user of another clinic does not exist here.
  if (!z.string().uuid().safeParse(id).success || !(await isClinicMember(scope, id))) {
    return jsonResponse({ error: { code: "MFA_USER_NOT_FOUND", message: "Usuário não encontrado." } }, 404);
  }
  const parsed = mfaCodeSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return jsonResponse(
      { error: { code: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message ?? "Dados inválidos." } },
      422,
    );
  }

  try {
    const result = await resetUserMfa(actor, id, parsed.data, extractRequestClientMetadata(request.headers));
    return jsonResponse({ data: result }, 200);
  } catch (error: unknown) {
    if (error instanceof AuthorizationError) {
      return jsonResponse({ error: { code: error.code, message: error.userMessagePtBr } }, error.statusCode);
    }
    if (error instanceof MfaError) {
      return jsonResponse(
        { error: { code: error.code, message: error.userMessagePtBr } },
        error.status,
        mfaRetryHeaders(error),
      );
    }
    logger.error("Unhandled error in admin MFA reset API route", {
      route: "POST /api/v1/admin/users/[id]/mfa-reset",
      actorId: actor.userId,
      targetUserId: id,
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
    return jsonResponse(
      { error: { code: "INTERNAL_ERROR", message: "Erro interno ao redefinir a verificação em duas etapas." } },
      500,
    );
  }
}
