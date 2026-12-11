import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import { clinicalRecordIdParamSchema } from "@/lib/clinical/clinical-schemas";
import { signClinicalRecord } from "@/lib/clinical/clinical-service";
import { apiHandler } from "@/lib/http/api-handler";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

interface SignRouteContext {
  readonly params: Promise<{ readonly id: string }>;
}

export const POST = apiHandler(
  "POST /api/v1/clinical-records/[id]/sign",
  async (request: NextRequest, context: SignRouteContext): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }
    const { actor, scope } = tenant;

    const { id } = await context.params;
    const recordId = clinicalRecordIdParamSchema.parse(id);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const signed = await signClinicalRecord(scope, actor, recordId, clientMeta);

    return jsonResponse({ data: signed }, 200);
  },
  { validationMessage: "Dados inválidos." },
);
