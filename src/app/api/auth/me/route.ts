import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { logger } from "@/lib/logger";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

/** The signed-in actor with the roles of the active clinic, and that clinic. */
export async function GET(request: NextRequest) {
  try {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }

    return NextResponse.json(
      {
        actor: tenant.actor,
        clinic: {
          id: tenant.clinicId,
          displayName: tenant.shellClinic.displayName,
          canSwitchClinic: tenant.shellClinic.canSwitchClinic,
        },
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
