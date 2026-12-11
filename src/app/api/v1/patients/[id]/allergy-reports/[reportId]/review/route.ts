import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import {
  reviewAllergyReport,
  reviewAllergyReportSchema,
} from "@/lib/clinical/allergy-report-service";
import { apiHandler } from "@/lib/http/api-handler";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

interface AllergyReportReviewRouteContext {
  readonly params: Promise<{ readonly id: string; readonly reportId: string }>;
}

/** Confirms a patient-reported allergy into recorded allergies, or dismisses it with a reason. */
export const POST = apiHandler(
  "POST /api/v1/patients/[id]/allergy-reports/[reportId]/review",
  async (request: NextRequest, context: AllergyReportReviewRouteContext): Promise<NextResponse> => {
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

    const { id, reportId } = await context.params;
    const input = reviewAllergyReportSchema.parse(body);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const reviewed = await reviewAllergyReport(scope, actor, id, reportId, input, clientMeta);
    return jsonResponse({ data: reviewed }, 200);
  },
);
