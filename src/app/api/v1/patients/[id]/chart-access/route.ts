import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import {
  getChartAccessStatus,
  grantChartAccess,
  grantChartAccessSchema,
} from "@/lib/clinical/chart-access-service";
import { apiHandler } from "@/lib/http/api-handler";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

interface ChartAccessRouteContext {
  readonly params: Promise<{ readonly id: string }>;
}

/** `GET`: where the patient search sends this clinician (spec 03, D5). Reads no chart content. */
export const GET = apiHandler(
  "GET /api/v1/patients/[id]/chart-access",
  async (request: NextRequest, context: ChartAccessRouteContext): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }
    const { actor, scope } = tenant;
    const { id } = await context.params;
    const access = await getChartAccessStatus(scope, actor, id);
    return jsonResponse({ data: access }, 200);
  },
);

/** `POST { reasonCode, reasonNote? }`: opens the chart until the end of the clinic day, audited. */
export const POST = apiHandler(
  "POST /api/v1/patients/[id]/chart-access",
  async (request: NextRequest, context: ChartAccessRouteContext): Promise<NextResponse> => {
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
        { error: { code: "INVALID_JSON", message: "Corpo da requisição inválido." } },
        400,
      );
    }

    const { id } = await context.params;
    const fields = typeof body === "object" && body !== null ? body : {};
    const input = grantChartAccessSchema.parse({ ...fields, patientId: id });
    const grant = await grantChartAccess(
      scope,
      actor,
      input,
      extractRequestClientMetadata(request.headers),
    );
    return jsonResponse(
      { data: { grantId: grant.grantId, expiresAt: grant.expiresAt.toISOString() } },
      201,
    );
  },
);
