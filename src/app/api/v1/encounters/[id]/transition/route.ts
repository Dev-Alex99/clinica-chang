import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import {
  mapEncounterRouteError,
  transitionEncounter,
  transitionEncounterInputSchema,
} from "@/lib/encounters/encounter-service";
import { apiHandler } from "@/lib/http/api-handler";

export const POST = apiHandler(
  "POST /api/v1/encounters/[id]/transition",
  async (
    request: NextRequest,
    context: { params: Promise<{ id: string }> },
  ): Promise<NextResponse> => {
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

    const parsedInput = transitionEncounterInputSchema.parse(body);
    const { id } = await context.params;
    const clientMeta = extractRequestClientMetadata(request.headers);

    const updated = await transitionEncounter(scope, actor, id, parsedInput, clientMeta);

    return NextResponse.json(
      { data: updated },
      { status: 200, headers: { "Cache-Control": "no-store" } },
    );
  },
  { mapError: mapEncounterRouteError, format: "problem" },
);
