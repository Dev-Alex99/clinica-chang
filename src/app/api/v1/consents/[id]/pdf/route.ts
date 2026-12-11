import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { ZodError } from "zod";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { AuthorizationError } from "@/lib/auth/rbac";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import { consentIdParamSchema, renderConsentTermPdf } from "@/lib/consents/consent-service";
import { apiHandler } from "@/lib/http/api-handler";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

interface ConsentPdfRouteContext {
  readonly params: Promise<{ readonly id: string }>;
}

export const GET = apiHandler(
  "GET /api/v1/consents/[id]/pdf",
  async (request: NextRequest, context: ConsentPdfRouteContext): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }
    const { actor, scope } = tenant;

    try {
      const { id } = await context.params;
      const consentId = consentIdParamSchema.parse(id);
      const clientMeta = extractRequestClientMetadata(request.headers);
      const rendered = await renderConsentTermPdf(scope, actor, consentId, clientMeta);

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
              message: "Identificador do termo de consentimento inválido.",
            },
          },
          422,
        );
      }

      throw error;
    }
  },
);
