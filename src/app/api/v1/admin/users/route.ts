import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { createAdminUserSchema, listAdminUsers } from "@/lib/admin/users-service";
import { inviteClinicMember } from "@/lib/invitations/invitation-service";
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
  "GET /api/v1/admin/users",
  async (request: NextRequest): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }
    const { actor, scope } = tenant;

    const users = await listAdminUsers(scope, actor);
    return jsonResponse({ users }, 200);
  },
  { validationMessage: "Dados de usuário inválidos." },
);

export const POST = apiHandler(
  "POST /api/v1/admin/users",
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

    const parsed = createAdminUserSchema.parse(body);
    const clientMeta = extractRequestClientMetadata(request.headers);
    // Spec 02, ticket 14: the same status and shape whether or not the email had an account.
    const { invitation } = await inviteClinicMember(scope, actor, parsed, clientMeta);
    return jsonResponse(
      {
        message: "Convite criado; entregue o código ao profissional.",
        invitation: {
          email: invitation.email,
          code: invitation.code,
          expiresAt: invitation.expiresAt.toISOString(),
        },
      },
      201,
    );
  },
  { validationMessage: "Dados de usuário inválidos." },
);
