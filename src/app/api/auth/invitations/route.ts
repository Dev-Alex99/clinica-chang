import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { AdminUserConflictError, AdminUserValidationError } from "@/lib/admin/admin-user-schemas";
import { TERMS_ACCEPTANCE_REQUIRED_MESSAGE } from "@/lib/auth/platform-terms";
import { extractRequestClientMetadata, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import {
  acceptClinicInvitation,
  invitationAcceptanceSchema,
} from "@/lib/invitations/invitation-acceptance";
import { logger } from "@/lib/logger";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

function respond(
  body: Record<string, unknown>,
  status: number,
  headers: Record<string, string> = {},
): NextResponse {
  return NextResponse.json(body, { status, headers: { ...NO_STORE_HEADERS, ...headers } });
}

function refusal(
  code: string,
  message: string,
  status: number,
  headers: Record<string, string> = {},
): NextResponse {
  return respond({ error: { code, message } }, status, headers);
}

/**
 * "Convites": the signed-in account accepts an invitation to join a clinic with the code the
 * clinic's admin handed over (spec 02, ticket 14). Works with or without an active clinic, but
 * never for a session that still owes a new password or a mandatory second factor.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  const parsed = invitationAcceptanceSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return refusal("VALIDATION_ERROR", parsed.error.issues[0]?.message ?? "Dados inválidos.", 422);
  }

  try {
    const outcome = await acceptClinicInvitation(
      request.cookies.get(SESSION_COOKIE_NAME)?.value ?? "",
      parsed.data,
      extractRequestClientMetadata(request.headers),
    );
    switch (outcome.kind) {
      case "UNAUTHENTICATED":
        return refusal("UNAUTHORIZED", "Autenticação necessária.", 401);
      case "TERMS_ACCEPTANCE_REQUIRED":
        return refusal("TERMS_ACCEPTANCE_REQUIRED", TERMS_ACCEPTANCE_REQUIRED_MESSAGE, 403);
      case "MFA_ENROLLMENT_REQUIRED":
        return refusal(
          "MFA_SETUP_REQUIRED",
          "Configure a verificação em duas etapas antes de aceitar um convite.",
          403,
        );
      case "RATE_LIMITED":
        return refusal(
          "INVITATION_RATE_LIMITED",
          "Muitas tentativas. Aguarde alguns minutos e tente novamente.",
          429,
          {
            "Retry-After": String(outcome.retryAfterSeconds),
          },
        );
      case "INVALID_CODE":
        return refusal(
          "INVITATION_INVALID",
          "Código de convite inválido, expirado ou já utilizado.",
          422,
        );
      case "ALREADY_MEMBER":
        return refusal("ALREADY_MEMBER", "Sua conta já faz parte desta clínica.", 409);
      case "NEW_PASSWORD_REQUIRED":
        return refusal(
          "NEW_PASSWORD_REQUIRED",
          "Para entrar em mais uma clínica, confirme sua senha atual e defina uma nova. Em seguida, configure a verificação em duas etapas.",
          409,
        );
      case "CURRENT_PASSWORD_INVALID":
        return refusal("CURRENT_PASSWORD_INVALID", "A senha atual não confere.", 422);
      case "ACCEPTED":
        return respond(
          {
            data: {
              clinic: { id: outcome.clinic.clinicId, displayName: outcome.clinic.displayName },
              mfaSetupRequired: outcome.mfaSetupRequired,
            },
          },
          200,
        );
    }
  } catch (error: unknown) {
    if (error instanceof AdminUserConflictError || error instanceof AdminUserValidationError) {
      return refusal(error.code, error.userMessagePtBr, error.statusCode);
    }
    logger.error("Unexpected error accepting a clinic invitation", {
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
    return refusal("INTERNAL_ERROR", "Erro interno ao aceitar o convite.", 500);
  }
}
