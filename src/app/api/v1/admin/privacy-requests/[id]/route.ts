import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { apiHandler } from "@/lib/http/api-handler";
import {
  getDataSubjectRequestById,
  updateDataSubjectRequest,
  updateDataSubjectRequestSchema,
} from "@/lib/privacy/data-subject-requests-service";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

interface PrivacyRequestRouteContext {
  readonly params: Promise<{ readonly id: string }>;
}

export const GET = apiHandler(
  "GET /api/v1/admin/privacy-requests/[id]",
  async (request: NextRequest, context: PrivacyRequestRouteContext): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }

    const { id } = await context.params;
    const item = await getDataSubjectRequestById(
      tenant.scope,
      tenant.actor,
      id,
      extractRequestClientMetadata(request.headers),
    );
    return jsonResponse({ data: item }, 200);
  },
  { validationMessage: "Identificador de solicitação inválido." },
);

export const PATCH = apiHandler(
  "PATCH /api/v1/admin/privacy-requests/[id]",
  async (request: NextRequest, context: PrivacyRequestRouteContext): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }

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
    const input = updateDataSubjectRequestSchema.parse(body);
    const updated = await updateDataSubjectRequest(
      tenant.scope,
      tenant.actor,
      id,
      input,
      extractRequestClientMetadata(request.headers),
    );
    return jsonResponse({ data: updated }, 200);
  },
  { validationMessage: "Dados de atualização da solicitação inválidos." },
);
