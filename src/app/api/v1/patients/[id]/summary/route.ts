import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { getPatientSummary } from "@/lib/clinical/patient-summary-service";
import { apiHandler } from "@/lib/http/api-handler";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

interface PatientSummaryRouteContext {
  readonly params: Promise<{ readonly id: string }>;
}

/** `GET ?encounterId=`: the patient summary of the workspace header, in one request (spec 03, D4). */
export const GET = apiHandler(
  "GET /api/v1/patients/[id]/summary",
  async (request: NextRequest, context: PatientSummaryRouteContext): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }
    const { actor, scope } = tenant;
    const { id } = await context.params;
    const encounterId = request.nextUrl.searchParams.get("encounterId");
    const summary = await getPatientSummary(
      scope,
      actor,
      id,
      encounterId === null ? {} : { encounterId },
      extractRequestClientMetadata(request.headers),
    );
    return NextResponse.json({ data: summary }, { status: 200, headers: NO_STORE_HEADERS });
  },
  { validationMessage: "Dados inválidos." },
);
