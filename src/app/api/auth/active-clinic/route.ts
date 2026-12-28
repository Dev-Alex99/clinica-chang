import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { TERMS_ACCEPTANCE_REQUIRED_MESSAGE } from "@/lib/auth/platform-terms";
import {
  extractRequestClientMetadata,
  selectActiveClinic,
  SESSION_COOKIE_NAME,
} from "@/lib/auth/session";
import { logger } from "@/lib/logger";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

const selectClinicBodySchema = z.object({ clinicId: z.string().uuid() });

function respond(body: Record<string, unknown>, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

/**
 * Switches the session to another of the user's clinics (spec 02, D3). The token is not
 * rotated; every tab still rendered in the previous clinic gets 409 on its next mutation.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  const body: unknown = await request.json().catch(() => null);
  const parsed = selectClinicBodySchema.safeParse(body);
  if (!parsed.success) {
    return respond({ error: { code: "VALIDATION_ERROR", message: "Clínica inválida." } }, 422);
  }

  try {
    const outcome = await selectActiveClinic(
      request.cookies.get(SESSION_COOKIE_NAME)?.value ?? "",
      parsed.data.clinicId,
      extractRequestClientMetadata(request.headers),
    );
    switch (outcome.kind) {
      case "UNAUTHENTICATED":
        return respond(
          { error: { code: "UNAUTHORIZED", message: "Autenticação necessária." } },
          401,
        );
      case "TERMS_ACCEPTANCE_REQUIRED":
        return respond(
          {
            error: {
              code: "TERMS_ACCEPTANCE_REQUIRED",
              message: TERMS_ACCEPTANCE_REQUIRED_MESSAGE,
            },
          },
          403,
        );
      case "CLINIC_NOT_AVAILABLE":
        return respond(
          {
            error: {
              code: "CLINIC_NOT_AVAILABLE",
              message: "Você não tem acesso ativo a esta clínica.",
            },
          },
          404,
        );
      case "SELECTED":
        return respond(
          {
            data: {
              clinic: { id: outcome.clinic.clinicId, displayName: outcome.clinic.displayName },
              roles: outcome.actor.roles,
              mfaSetupRequired: outcome.mfaSetupRequired,
            },
          },
          200,
        );
    }
  } catch (error: unknown) {
    logger.error("Unexpected error selecting the active clinic", {
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
    return respond(
      { error: { code: "INTERNAL_ERROR", message: "Erro interno ao selecionar a clínica." } },
      500,
    );
  }
}
