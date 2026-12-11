import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { ZodError } from "zod";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { AuthorizationError } from "@/lib/auth/rbac";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import { generatePaymentReceiptPdf } from "@/lib/finance/finance-service";
import { paymentIdParamSchema } from "@/lib/finance/finance-schemas";
import { apiHandler } from "@/lib/http/api-handler";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

interface PaymentReceiptRouteContext {
  readonly params: Promise<{ readonly id: string }>;
}

export const GET = apiHandler(
  "GET /api/v1/finance/payments/[id]/receipt",
  async (request: NextRequest, context: PaymentReceiptRouteContext): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }
    const { actor, scope } = tenant;

    try {
      const { id } = await context.params;
      const paymentId = paymentIdParamSchema.parse(id);
      const clientMeta = extractRequestClientMetadata(request.headers);
      const rendered = await generatePaymentReceiptPdf(scope, actor, paymentId, clientMeta);

      return new NextResponse(Buffer.from(rendered.bytes), {
        status: 200,
        headers: {
          "Content-Type": rendered.mimeType,
          "Content-Disposition": `inline; filename="${rendered.fileName}"`,
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
        },
      });
    } catch (error: unknown) {
      if (error instanceof AuthorizationError) {
        return jsonResponse(
          { error: { code: error.code, message: error.userMessagePtBr } },
          error.statusCode,
        );
      }

      if (error instanceof ZodError) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Identificador de pagamento inválido.",
            },
          },
          422,
        );
      }

      throw error;
    }
  },
);
