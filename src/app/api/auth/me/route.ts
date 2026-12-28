import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { resolveSessionContext, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { hasUserAcceptedCurrentTerms } from "@/lib/auth/terms-acceptance-service";
import { logger } from "@/lib/logger";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

/**
 * The signed-in actor with the roles of the active clinic, and that clinic.
 * Remains accessible while Platform Terms acceptance is pending so the client can inspect the
 * current session state without receiving `403 TERMS_ACCEPTANCE_REQUIRED`.
 */
export async function GET(request: NextRequest) {
  try {
    const token = request.cookies.get(SESSION_COOKIE_NAME)?.value ?? "";
    const session = await resolveSessionContext(token, { includePendingTermsAcceptance: true });

    if (session.kind === "UNAUTHENTICATED" || session.kind === "MFA_ENROLLMENT_REQUIRED") {
      return NextResponse.json(
        { error: { code: "UNAUTHORIZED", message: "Autenticação necessária." } },
        { status: 401, headers: NO_STORE_HEADERS },
      );
    }

    const termsAcceptanceRequired = !(await hasUserAcceptedCurrentTerms(session.identity.userId));

    if (session.kind === "NO_CLINIC") {
      if (termsAcceptanceRequired) {
        return NextResponse.json(
          { actor: null, clinic: null, termsAcceptanceRequired: true },
          { status: 200, headers: NO_STORE_HEADERS },
        );
      }
      return NextResponse.json(
        {
          error: {
            code: "CLINIC_SELECTION_REQUIRED",
            message: "Nenhuma clínica ativa nesta sessão. Selecione a clínica para continuar.",
          },
        },
        { status: 409, headers: NO_STORE_HEADERS },
      );
    }

    return NextResponse.json(
      {
        actor: session.actor,
        clinic: {
          id: session.clinic.clinicId,
          displayName: session.clinic.displayName,
          canSwitchClinic: session.clinics.length > 1,
        },
        termsAcceptanceRequired,
      },
      { status: 200, headers: NO_STORE_HEADERS },
    );
  } catch (error: unknown) {
    logger.error("Unexpected error resolving current actor", {
      errorName: error instanceof Error ? error.name : "UnknownError",
    });

    return NextResponse.json(
      { error: "Erro interno ao verificar sessão." },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }
}
