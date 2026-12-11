import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { createSpecialty } from "@/lib/admin/specialties-service";
import { createSpecialtySchema } from "@/lib/admin/specialty-schemas";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import { apiHandler } from "@/lib/http/api-handler";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

export const POST = apiHandler(
  "POST /api/v1/admin/specialties",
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

    const parsed = createSpecialtySchema.parse(body);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const createdSpecialty = await createSpecialty(scope, actor, parsed, clientMeta);
    return jsonResponse({ data: createdSpecialty }, 201);
  },
  { validationMessage: "Dados da especialidade inválidos." },
);
