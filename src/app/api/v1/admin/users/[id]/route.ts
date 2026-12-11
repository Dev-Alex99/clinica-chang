import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import {
  deleteAdminUser,
  getAdminUser,
  updateAdminUser,
  updateAdminUserSchema,
} from "@/lib/admin/users-service";
import { requireTenantContext } from "@/lib/auth/tenant-context";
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

/** One member of the active clinic; a user who is not a member here is not found (404). */
export const GET = apiHandler(
  "GET /api/v1/admin/users/[id]",
  async (request: NextRequest, context: RouteContext): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }
    const { actor, scope } = tenant;
    const { id } = await context.params;

    const user = await getAdminUser(scope, actor, id);
    return jsonResponse({ user }, 200);
  },
);

export const PATCH = apiHandler(
  "PATCH /api/v1/admin/users/[id]",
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

    const parsed = updateAdminUserSchema.parse(body);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const user = await updateAdminUser(scope, actor, id, parsed, clientMeta);
    return jsonResponse({ user }, 200);
  },
  { validationMessage: "Dados de atualização inválidos." },
);

export const DELETE = apiHandler(
  "DELETE /api/v1/admin/users/[id]",
  async (request: NextRequest, context: RouteContext): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }
    const { actor, scope } = tenant;

    const { id } = await context.params;

    const clientMeta = extractRequestClientMetadata(request.headers);
    const deleted = await deleteAdminUser(scope, actor, id, clientMeta);
    return jsonResponse({ data: deleted }, 200);
  },
  { validationMessage: "ID de usuário inválido." },
);
