import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import { createOrUpdateServicePrice, listServicePrices } from "@/lib/finance/finance-service";
import { servicePriceUpsertSchema } from "@/lib/finance/finance-schemas";
import { apiHandler } from "@/lib/http/api-handler";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

export const GET = apiHandler(
  "GET /api/v1/finance/prices",
  async (request: NextRequest): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }
    const { actor, scope } = tenant;

    const prices = await listServicePrices(scope, actor);
    return jsonResponse({ data: prices }, 200);
  },
);

export const POST = apiHandler(
  "POST /api/v1/finance/prices",
  async (request: NextRequest): Promise<NextResponse> => {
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
        { error: { code: "INVALID_JSON", message: "Corpo da requisição JSON inválido." } },
        400,
      );
    }

    const parsed = servicePriceUpsertSchema.parse(body);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const saved = await createOrUpdateServicePrice(scope, actor, parsed, clientMeta);
    return jsonResponse({ data: saved }, parsed.id !== undefined ? 200 : 201);
  },
  { validationMessage: "Dados de preço de serviço inválidos." },
);
