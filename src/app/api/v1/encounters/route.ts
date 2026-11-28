import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { ENCOUNTER_STATUSES } from "@/db/schema/enums";
import type { EncounterStatus } from "@/db/schema/enums";
import {
  extractRequestClientMetadata,
  getCurrentActor,
} from "@/lib/auth/session";
import {
  checkInEncounter,
  checkInEncounterInputSchema,
  listEncounters,
  mapEncounterRouteError,
} from "@/lib/encounters/encounter-service";
import type { ListEncountersFilters } from "@/lib/encounters/encounter-service";

function isEncounterStatus(value: string): value is EncounterStatus {
  return (ENCOUNTER_STATUSES as readonly string[]).includes(value);
}

export async function GET(request: NextRequest): Promise<NextResponse> {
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

    const searchParams = request.nextUrl.searchParams;
    const rawDate = searchParams.get("date");
    const rawStatus = searchParams.get("status");
    const rawProfessionalId = searchParams.get("professionalId");
    const rawMineOnly = searchParams.get("mineOnly");

    if (rawStatus !== null && rawStatus.length > 0 && !isEncounterStatus(rawStatus)) {
      return NextResponse.json(
        {
          type: "about:blank",
          title: "Bad Request",
          status: 400,
          code: "VALIDATION_ERROR",
          detail: "Filtro de status inválido.",
        },
        { status: 400, headers: { "Cache-Control": "no-store" } },
      );
    }

    const filters: ListEncountersFilters = {
      ...(rawDate !== null && rawDate.length > 0 ? { date: rawDate } : {}),
      ...(rawStatus !== null && rawStatus.length > 0 && isEncounterStatus(rawStatus)
        ? { status: rawStatus }
        : {}),
      ...(rawProfessionalId !== null && rawProfessionalId.length > 0
        ? { professionalId: rawProfessionalId }
        : {}),
      ...(rawMineOnly === "true" || rawMineOnly === "1" ? { mineOnly: true } : {}),
    };

    const items = await listEncounters(actor, filters);
    return NextResponse.json(
      { data: items },
      { status: 200, headers: { "Cache-Control": "no-store" } },
    );
  } catch (error: unknown) {
    return mapEncounterRouteError(error);
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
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

    const parsedInput = checkInEncounterInputSchema.parse(body);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const created = await checkInEncounter(actor, parsedInput, clientMeta);

    return NextResponse.json(
      { data: created },
      { status: 201, headers: { "Cache-Control": "no-store" } },
    );
  } catch (error: unknown) {
    return mapEncounterRouteError(error);
  }
}
