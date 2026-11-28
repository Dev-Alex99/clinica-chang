import { NextResponse } from "next/server";
import { getCurrentActor } from "@/lib/auth/session";
import { logger } from "@/lib/logger";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

export async function GET() {
  try {
    const actor = await getCurrentActor();
    if (actor === null) {
      return NextResponse.json(
        { error: "Não autenticado." },
        { status: 401, headers: NO_STORE_HEADERS },
      );
    }

    return NextResponse.json(
      { actor },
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
