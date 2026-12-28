import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { apiHandler } from "@/lib/http/api-handler";
import {
  createDataSubjectRequest,
  createDataSubjectRequestSchema,
  listDataSubjectRequests,
} from "@/lib/privacy/data-subject-requests-service";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

export const GET = apiHandler(
  "GET /api/v1/admin/privacy-requests",
  async (request: NextRequest): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }

    const rawQuery: Record<string, string> = {};
    request.nextUrl.searchParams.forEach((value, key) => {
      rawQuery[key] = value;
    });

    const result = await listDataSubjectRequests(
      tenant.scope,
      tenant.actor,
      rawQuery,
      extractRequestClientMetadata(request.headers),
    );

    return jsonResponse(
      {
        data: result.items,
        summary: result.summary,
        pagination: {
          total: result.total,
          limit: result.limit,
          offset: result.offset,
        },
      },
      200,
    );
  },
  { validationMessage: "Filtros de solicitações inválidos." },
);

export const POST = apiHandler(
  "POST /api/v1/admin/privacy-requests",
  async (request: NextRequest): Promise<NextResponse> => {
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

    const input = createDataSubjectRequestSchema.parse(body);
    const created = await createDataSubjectRequest(
      tenant.scope,
      tenant.actor,
      input,
      extractRequestClientMetadata(request.headers),
    );

    return jsonResponse({ data: created }, 201);
  },
  { validationMessage: "Dados da solicitação de titular inválidos." },
);
