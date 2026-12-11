import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import {
  getEncounterTriage,
  recordTriage,
  recordTriageInputSchema,
} from "@/lib/triage/triage-service";
import { apiHandler } from "@/lib/http/api-handler";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

interface TriageRouteContext {
  readonly params: Promise<{ readonly id: string }>;
}

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

/** `GET`: the encounter's reception triage (or `null`) and whether head circumference applies. */
export const GET = apiHandler(
  "GET /api/v1/encounters/[id]/triage",
  async (request: NextRequest, context: TriageRouteContext): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }
    const { actor, scope } = tenant;
    const { id } = await context.params;
    const result = await getEncounterTriage(
      scope,
      actor,
      id,
      extractRequestClientMetadata(request.headers),
    );
    return jsonResponse({ data: result }, 200);
  },
);

/** `PUT`: creates or updates the triage while the patient waits (spec 03, D3). */
export const PUT = apiHandler(
  "PUT /api/v1/encounters/[id]/triage",
  async (request: NextRequest, context: TriageRouteContext): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }
    const { actor, scope } = tenant;
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return jsonResponse(
        { error: { code: "INVALID_JSON", message: "Corpo da requisição JSON inválido." } },
        400,
      );
    }
    const { id } = await context.params;
    const input = recordTriageInputSchema.parse(body);
    const triage = await recordTriage(
      scope,
      actor,
      id,
      input,
      extractRequestClientMetadata(request.headers),
    );
    return jsonResponse({ data: triage }, 200);
  },
);
