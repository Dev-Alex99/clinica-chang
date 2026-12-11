import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import {
  promoteRecordCodeSchema,
  promoteRecordCodeToProblem,
} from "@/lib/clinical/promote-condition-service";
import { apiHandler } from "@/lib/http/api-handler";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

interface PromoteCodeRouteContext {
  readonly params: Promise<{ readonly id: string }>;
}

/**
 * Promotes a code of the prontuário to an active problem of the patient (spec 03, D4): 201 with
 * the new problem, or 200 with the active problem that already has the code.
 */
export const POST = apiHandler(
  "POST /api/v1/clinical-records/[id]/promote-code",
  async (request: NextRequest, context: PromoteCodeRouteContext): Promise<NextResponse> => {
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
    const clientMeta = extractRequestClientMetadata(request.headers);
    const { condition, created } = await promoteRecordCodeToProblem(
      scope,
      actor,
      id,
      promoteRecordCodeSchema.parse(body),
      clientMeta,
    );
    return jsonResponse({ data: condition, created }, created ? 201 : 200);
  },
  { validationMessage: "Dados inválidos." },
);
