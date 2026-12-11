import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { apiHandler } from "@/lib/http/api-handler";
import { getEncounterImmunotherapy } from "@/lib/immunotherapy/immunotherapy-observations-service";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

interface RouteContext {
  readonly params: Promise<{ readonly id: string }>;
}

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

/** `GET`: the encounter's doses still without a reaction and the next date, for the one-click close. */
export const GET = apiHandler(
  "GET /api/v1/encounters/[id]/immunotherapy",
  async (request: NextRequest, context: RouteContext): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }
    const { id } = await context.params;
    const result = await getEncounterImmunotherapy(
      tenant.scope,
      tenant.actor,
      id,
      extractRequestClientMetadata(request.headers),
    );
    return jsonResponse({ data: result }, 200);
  },
);
