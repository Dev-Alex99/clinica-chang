import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { ENCOUNTER_STATUSES } from "@/db/schema/enums";
import type { EncounterStatus } from "@/db/schema/enums";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import {
  checkInEncounter,
  checkInEncounterInputSchema,
  listEncounters,
  mapEncounterRouteError,
} from "@/lib/encounters/encounter-service";
import type { ListEncountersFilters } from "@/lib/encounters/encounter-service";
import { apiHandler } from "@/lib/http/api-handler";

function isEncounterStatus(value: string): value is EncounterStatus {
  return (ENCOUNTER_STATUSES as readonly string[]).includes(value);
}

export const GET = apiHandler(
  "GET /api/v1/encounters",
  async (request: NextRequest): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }
    const { actor, scope } = tenant;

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

    const items = await listEncounters(scope, actor, filters);
    return NextResponse.json(
      { data: items },
      { status: 200, headers: { "Cache-Control": "no-store" } },
    );
  },
  { mapError: mapEncounterRouteError, format: "problem" },
);

export const POST = apiHandler(
  "POST /api/v1/encounters",
  async (request: NextRequest): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }
    const { actor, scope } = tenant;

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
    const created = await checkInEncounter(scope, actor, parsedInput, clientMeta);

    return NextResponse.json(
      { data: created },
      { status: 201, headers: { "Cache-Control": "no-store" } },
    );
  },
  { mapError: mapEncounterRouteError, format: "problem" },
);
