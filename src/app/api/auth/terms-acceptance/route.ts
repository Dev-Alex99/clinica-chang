import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { extractRequestClientMetadata, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import {
  acceptPlatformTerms,
  termsAcceptanceBodySchema,
} from "@/lib/auth/terms-acceptance-service";
import { logger } from "@/lib/logger";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

function respond(body: Record<string, unknown>, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

/**
 * Records the signed-in account's acceptance of the current Platform Terms of Use (LGPD ticket 6)
 * and returns the next gate destination (`mustChangePassword` / `needsClinicSelection` /
 * `mfaSetupRequired` / role home).
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  const rawBody: unknown = await request.json().catch(() => null);
  const parsed = termsAcceptanceBodySchema.safeParse(rawBody);
  if (!parsed.success) {
    return respond(
      {
        error: {
          code: "VALIDATION_ERROR",
          message: parsed.error.issues[0]?.message ?? "Dados inválidos.",
        },
      },
      422,
    );
  }

  try {
    const outcome = await acceptPlatformTerms(
      request.cookies.get(SESSION_COOKIE_NAME)?.value ?? "",
      {
        version: parsed.data.version,
        accepted: parsed.data.accepted,
        ...(parsed.data.nextPath !== undefined ? { nextPath: parsed.data.nextPath } : {}),
      },
      extractRequestClientMetadata(request.headers),
    );

    switch (outcome.kind) {
      case "UNAUTHENTICATED":
        return respond(
          { error: { code: "UNAUTHORIZED", message: "Autenticação necessária." } },
          401,
        );
      case "PASSWORD_CHANGE_REQUIRED":
        return respond(
          {
            error: {
              code: "PASSWORD_CHANGE_REQUIRED",
              message: "Defina uma nova senha antes de aceitar os Termos de Uso.",
            },
          },
          403,
        );
      case "VERSION_MISMATCH":
        return respond(
          {
            error: {
              code: "VALIDATION_ERROR",
              message:
                "A versão dos Termos de Uso está desatualizada. Recarregue a página e tente novamente.",
            },
          },
          422,
        );
      case "ACCEPTED":
        return respond(
          {
            accepted: true,
            termsVersion: outcome.termsVersion,
            mustChangePassword: outcome.mustChangePassword,
            needsClinicSelection: outcome.needsClinicSelection,
            mfaSetupRequired: outcome.mfaSetupRequired,
            nextPath: outcome.nextPath,
          },
          200,
        );
    }
  } catch (error: unknown) {
    logger.error("Unexpected error accepting platform terms", {
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
    return respond(
      {
        error: {
          code: "INTERNAL_ERROR",
          message: "Erro interno ao registrar a aceitação dos Termos de Uso.",
        },
      },
      500,
    );
  }
}
