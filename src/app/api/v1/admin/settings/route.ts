import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import {
  getClinicSettings,
  updateClinicSettings,
  updateClinicSettingsSchema,
} from "@/lib/admin/clinic-settings-service";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import { apiHandler } from "@/lib/http/api-handler";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

export const GET = apiHandler(
  "GET /api/v1/admin/settings",
  async (request: NextRequest): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }
    const { actor, scope } = tenant;

    const settings = await getClinicSettings(scope, actor);
    return jsonResponse({ settings }, 200);
  },
  { validationMessage: "Dados das configurações da clínica inválidos." },
);

export const PATCH = apiHandler(
  "PATCH /api/v1/admin/settings",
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

    const parsed = updateClinicSettingsSchema.parse(body);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const settings = await updateClinicSettings(scope, actor, parsed, clientMeta);
    return jsonResponse({ settings }, 200);
  },
  { validationMessage: "Dados das configurações da clínica inválidos." },
);
