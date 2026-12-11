import { NextResponse } from "next/server";

/** HTTP mapping shared by the `/api/v1/psychology-records` routes. Never echoes record content. */

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

export function psychologyJsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

