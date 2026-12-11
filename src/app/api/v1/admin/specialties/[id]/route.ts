import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { deleteSpecialty, updateSpecialty } from "@/lib/admin/specialties-service";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { updateSpecialtySchema } from "@/lib/admin/specialty-schemas";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import { apiHandler } from "@/lib/http/api-handler";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

interface RouteContext {
  readonly params: Promise<{ readonly id: string }>;
}

export const PATCH = apiHandler(
  "PATCH /api/v1/admin/specialties/[id]",
  async (request: NextRequest, context: RouteContext): Promise<NextResponse> => {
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

    const parsed = updateSpecialtySchema.parse(body);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const updatedSpecialty = await updateSpecialty(scope, actor, id, parsed, clientMeta);
    return jsonResponse({ data: updatedSpecialty }, 200);
  },
  { validationMessage: "Dados da especialidade inválidos." },
);

export const DELETE = apiHandler(
  "DELETE /api/v1/admin/specialties/[id]",
  async (request: NextRequest, context: RouteContext): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }
    const { actor, scope } = tenant;

    const { id } = await context.params;

    const clientMeta = extractRequestClientMetadata(request.headers);
    const deletedSpecialty = await deleteSpecialty(scope, actor, id, clientMeta);
    return jsonResponse({ data: deletedSpecialty }, 200);
  },
  { validationMessage: "Dados da especialidade inválidos." },
);
