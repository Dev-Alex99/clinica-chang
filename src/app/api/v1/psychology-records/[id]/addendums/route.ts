import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import {
  createPsychologyAddendumSchema,
  psychologyRecordIdParamSchema,
} from "@/lib/psychology/psychology-schemas";
import { addPsychologyAddendum } from "@/lib/psychology/psychology-service";
import { apiHandler } from "@/lib/http/api-handler";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

interface PsychologyAddendumsRouteContext {
  readonly params: Promise<{ readonly id: string }>;
}

export const POST = apiHandler(
  "POST /api/v1/psychology-records/[id]/addendums",
  async (request: NextRequest, context: PsychologyAddendumsRouteContext): Promise<NextResponse> => {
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
    const recordId = psychologyRecordIdParamSchema.parse(id);
    const parsedInput = createPsychologyAddendumSchema.parse(body);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const addendum = await addPsychologyAddendum(scope, actor, recordId, parsedInput, clientMeta);

    return jsonResponse({ data: addendum }, 201);
  },
  { validationMessage: "Dados inválidos." },
);
