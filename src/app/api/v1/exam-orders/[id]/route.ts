import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import {
  examOrderIdParamSchema,
  updateExamOrder,
  updateExamOrderSchema,
} from "@/lib/clinical/exam-orders-service";
import { apiHandler } from "@/lib/http/api-handler";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

interface ExamOrderByIdRouteContext {
  readonly params: Promise<{ readonly id: string }>;
}

export const PATCH = apiHandler(
  "PATCH /api/v1/exam-orders/[id]",
  async (request: NextRequest, context: ExamOrderByIdRouteContext): Promise<NextResponse> => {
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
    const examOrderId = examOrderIdParamSchema.parse(id);
    const parsedInput = updateExamOrderSchema.parse(body);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const updated = await updateExamOrder(scope, actor, examOrderId, parsedInput, clientMeta);

    return jsonResponse({ data: updated }, 200);
  },
  { validationMessage: "Dados inválidos." },
);
