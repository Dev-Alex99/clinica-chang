import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { findTenantContext } from "@/lib/auth/tenant-context";
import { getPainelCalls, getPainelCallsForTvDevice } from "@/lib/painel/painel-service";
import { getCurrentTvDevice } from "@/lib/painel/tv-device-service";
import { apiHandler } from "@/lib/http/api-handler";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

export const GET = apiHandler(
  "GET /api/v1/painel/calls",
  async (request: NextRequest): Promise<NextResponse> => {
    const tenant = await findTenantContext(request);

    if (tenant !== null) {
      const { actor, scope } = tenant;
      const payload = await getPainelCalls(scope, actor);
      return jsonResponse({ data: payload }, 200);
    }

    const tvDevice = await getCurrentTvDevice();
    if (tvDevice === null || tvDevice.status !== "PAIRED") {
      return jsonResponse(
        { error: { code: "UNAUTHORIZED", message: "Autenticação necessária." } },
        401,
      );
    }

    const payload = await getPainelCallsForTvDevice(tvDevice);
    return jsonResponse({ data: payload }, 200);
  },
);
