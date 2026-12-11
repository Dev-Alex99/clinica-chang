import { NextResponse } from "next/server";

/** Responses shared by the `/api/v1/templates` routes; their errors go through `apiHandler`. */

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

export function templateJsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

export function invalidJsonResponse(): NextResponse {
  return templateJsonResponse(
    { error: { code: "INVALID_JSON", message: "Corpo da requisição inválido." } },
    400,
  );
}
