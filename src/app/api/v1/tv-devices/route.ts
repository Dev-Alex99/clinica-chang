import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import { listTvDevices, pairTvDeviceByCode } from "@/lib/painel/tv-device-service";
import { apiHandler } from "@/lib/http/api-handler";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

export const GET = apiHandler(
  "GET /api/v1/tv-devices",
  async (request: NextRequest): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }
    const { actor, scope } = tenant;

    const devices = await listTvDevices(scope, actor);
    return jsonResponse({ data: devices }, 200);
  },
  { validationMessage: "Verifique os dados informados." },
);

export const POST = apiHandler(
  "POST /api/v1/tv-devices",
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
        { error: { code: "INVALID_JSON", message: "Corpo da requisição inválido." } },
        400,
      );
    }

    const clientMeta = extractRequestClientMetadata(request.headers);
    const paired = await pairTvDeviceByCode(scope, actor, body, clientMeta);
    return jsonResponse({ data: paired }, 200);
  },
  { validationMessage: "Verifique os dados informados." },
);
