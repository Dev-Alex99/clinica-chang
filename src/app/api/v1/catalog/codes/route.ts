import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { searchCodesQuerySchema } from "@/lib/clinical/clinical-schemas";
import { searchClinicalCodes } from "@/lib/clinical/clinical-code-search";
import { apiHandler } from "@/lib/http/api-handler";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

export const GET = apiHandler(
  "GET /api/v1/catalog/codes",
  async (request: NextRequest): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }
    const { actor, scope } = tenant;

    const rawQuery: Record<string, string> = {};
    request.nextUrl.searchParams.forEach((value, key) => {
      rawQuery[key] = value;
    });

    const parsedQuery = searchCodesQuerySchema.parse(rawQuery);
    const result = await searchClinicalCodes(scope, actor, parsedQuery);

    return jsonResponse({ system: result.system, data: result.items }, 200);
  },
  { validationMessage: "Parâmetros de busca inválidos." },
);
