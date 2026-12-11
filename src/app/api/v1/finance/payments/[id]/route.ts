import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import { cancelPayment } from "@/lib/finance/finance-service";
import { cancelPaymentSchema, paymentIdParamSchema } from "@/lib/finance/finance-schemas";
import { apiHandler } from "@/lib/http/api-handler";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

interface PaymentRouteContext {
  readonly params: Promise<{ readonly id: string }>;
}

export const PATCH = apiHandler(
  "PATCH /api/v1/finance/payments/[id]",
  async (request: NextRequest, context: PaymentRouteContext): Promise<NextResponse> => {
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
        { error: { code: "INVALID_JSON", message: "Corpo da requisição JSON inválido." } },
        400,
      );
    }

    const { id } = await context.params;
    const paymentId = paymentIdParamSchema.parse(id);
    const parsed = cancelPaymentSchema.parse(body);
    const clientMeta = extractRequestClientMetadata(request.headers);

    const cancelled = await cancelPayment(scope, actor, paymentId, parsed, clientMeta);
    return jsonResponse({ data: cancelled }, 200);
  },
  { validationMessage: "Dados para cancelamento de pagamento inválidos." },
);
