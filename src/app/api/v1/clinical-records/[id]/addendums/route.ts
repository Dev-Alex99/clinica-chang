import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import { clinicalRecordIdParamSchema, createAddendumSchema } from "@/lib/clinical/clinical-schemas";
import { addClinicalRecordAddendum } from "@/lib/clinical/clinical-service";
import { apiHandler } from "@/lib/http/api-handler";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

interface AddendumsRouteContext {
  readonly params: Promise<{ readonly id: string }>;
}

export const POST = apiHandler(
  "POST /api/v1/clinical-records/[id]/addendums",
  async (request: NextRequest, context: AddendumsRouteContext): Promise<NextResponse> => {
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
    const recordId = clinicalRecordIdParamSchema.parse(id);
    const parsedInput = createAddendumSchema.parse(body);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const created = await addClinicalRecordAddendum(
      scope,
      actor,
      recordId,
      parsedInput,
      clientMeta,
    );

    return jsonResponse({ data: created }, 201);
  },
  { validationMessage: "Dados inválidos." },
);
