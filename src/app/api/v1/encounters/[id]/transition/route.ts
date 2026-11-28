import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import {
  extractRequestClientMetadata,
  getCurrentActor,
} from "@/lib/auth/session";
import {
  mapEncounterRouteError,
  transitionEncounter,
  transitionEncounterInputSchema,
} from "@/lib/encounters/encounter-service";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    const actor = await getCurrentActor();
    if (actor === null) {
      return NextResponse.json(
        {
          type: "about:blank",
          title: "Unauthorized",
          status: 401,
          code: "UNAUTHORIZED",
          detail: "Sessão expirada ou não autenticada.",
        },
        { status: 401, headers: { "Cache-Control": "no-store" } },
      );
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        {
          type: "about:blank",
          title: "Bad Request",
          status: 400,
          code: "INVALID_JSON",
          detail: "Corpo da requisição JSON inválido.",
        },
        { status: 400, headers: { "Cache-Control": "no-store" } },
      );
    }

    const parsedInput = transitionEncounterInputSchema.parse(body);
    const { id } = await context.params;
    const clientMeta = extractRequestClientMetadata(request.headers);

    const updated = await transitionEncounter(actor, id, parsedInput, clientMeta);

    return NextResponse.json(
      { data: updated },
      { status: 200, headers: { "Cache-Control": "no-store" } },
    );
  } catch (error: unknown) {
    return mapEncounterRouteError(error);
  }
}
