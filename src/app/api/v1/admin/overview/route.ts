import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { getAdminOverview } from "@/lib/admin/admin-overview-service";
import {
  createRoom,
  createRoomSchema,
  toggleRoomActive,
  toggleRoomActiveSchema,
} from "@/lib/admin/rooms-service";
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
  "GET /api/v1/admin/overview",
  async (request: NextRequest): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }
    const { actor, scope } = tenant;

    const overview = await getAdminOverview(scope, actor);
    return jsonResponse({ data: overview }, 200);
  },
  { validationMessage: "Dados inválidos." },
);

export const POST = apiHandler(
  "POST /api/v1/admin/overview",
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

    const parsed = createRoomSchema.parse(body);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const createdRoom = await createRoom(scope, actor, parsed, clientMeta);

    return jsonResponse({ data: createdRoom }, 201);
  },
  { validationMessage: "Dados inválidos." },
);

export const PATCH = apiHandler(
  "PATCH /api/v1/admin/overview",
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

    const parsed = toggleRoomActiveSchema.parse(body);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const updatedRoom = await toggleRoomActive(
      scope,
      actor,
      parsed.roomId,
      parsed.isActive,
      clientMeta,
    );

    return jsonResponse({ data: updatedRoom }, 200);
  },
  { validationMessage: "Dados inválidos." },
);
