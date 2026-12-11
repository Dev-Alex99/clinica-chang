import { cookies } from "next/headers";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { SESSION_COOKIE_NAME, extractRequestClientMetadata, lockSession } from "@/lib/auth/session";
import { logger } from "@/lib/logger";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const token = (await cookies()).get(SESSION_COOKIE_NAME)?.value ?? "";
    const locked = await lockSession(token, extractRequestClientMetadata(request.headers));
    return locked
      ? NextResponse.json({ ok: true }, { status: 200, headers: NO_STORE_HEADERS })
      : NextResponse.json(
          { error: "Sessão expirada." },
          { status: 401, headers: NO_STORE_HEADERS },
        );
  } catch (error: unknown) {
    logger.error("Unexpected error while locking session", {
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
    return NextResponse.json(
      { error: "Erro interno ao bloquear a sessão." },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }
}
