import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import { reissueConsentTerm } from "@/lib/consents/consent-reissue";
import { consentIdParamSchema } from "@/lib/consents/consent-service";
import { apiHandler } from "@/lib/http/api-handler";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

interface ConsentReissueRouteContext {
  readonly params: Promise<{ readonly id: string }>;
}

/** Issues a new signing link for a TCLE blocked by failed identity checks. */
export const POST = apiHandler(
  "POST /api/v1/consents/[id]/reissue",
  async (request: NextRequest, context: ConsentReissueRouteContext): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }
    const { actor, scope } = tenant;

    const { id } = await context.params;
    const consentId = consentIdParamSchema.parse(id);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const created = await reissueConsentTerm(scope, actor, consentId, clientMeta);

    return jsonResponse({ data: created }, 201);
  },
  { validationMessage: "Dados inválidos." },
);
