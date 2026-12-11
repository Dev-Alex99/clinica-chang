import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import {
  createExamOrder,
  createExamOrderSchema,
  listExamOrders,
  listExamOrdersQuerySchema,
} from "@/lib/clinical/exam-orders-service";
import { apiHandler } from "@/lib/http/api-handler";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

export const GET = apiHandler(
  "GET /api/v1/exam-orders",
  async (request: NextRequest): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }
    const { actor, scope } = tenant;

    const searchParams = request.nextUrl.searchParams;
    const rawStatus = searchParams.get("status");
    const parsedQuery = listExamOrdersQuerySchema.parse({
      patientId: searchParams.get("patientId") ?? "",
      ...(rawStatus !== null && rawStatus.trim().length > 0 ? { status: rawStatus.trim() } : {}),
    });

    const clientMeta = extractRequestClientMetadata(request.headers);
    const orders = await listExamOrders(scope, actor, parsedQuery, clientMeta);

    return jsonResponse({ data: orders }, 200);
  },
  { validationMessage: "Dados inválidos." },
);

export const POST = apiHandler(
  "POST /api/v1/exam-orders",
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

    const parsedInput = createExamOrderSchema.parse(body);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const created = await createExamOrder(scope, actor, parsedInput, clientMeta);

    return jsonResponse({ data: created }, 201);
  },
  { validationMessage: "Dados inválidos." },
);
