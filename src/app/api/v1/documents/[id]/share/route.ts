import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import { documentIdParamSchema } from "@/lib/documents/document-service";
import {
  createDocumentShareLink,
  createDocumentShareLinkOptionsSchema,
} from "@/lib/documents/share-service";
import { apiHandler } from "@/lib/http/api-handler";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

interface DocumentShareRouteContext {
  readonly params: Promise<{ readonly id: string }>;
}

export const POST = apiHandler(
  "POST /api/v1/documents/[id]/share",
  async (request: NextRequest, context: DocumentShareRouteContext): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }
    const { actor, scope } = tenant;

    let rawBody: unknown = {};
    const rawText = await request.text();
    if (rawText.trim().length > 0) {
      try {
        rawBody = JSON.parse(rawText);
      } catch {
        return jsonResponse(
          { error: { code: "INVALID_JSON", message: "Corpo da requisição inválido." } },
          400,
        );
      }
    }

    const { id } = await context.params;
    const validDocumentId = documentIdParamSchema.parse(id);
    const parsedOptions = createDocumentShareLinkOptionsSchema.parse(rawBody);
    const clientMeta = extractRequestClientMetadata(request.headers);

    const created = await createDocumentShareLink(
      scope,
      actor,
      validDocumentId,
      parsedOptions,
      clientMeta,
    );

    return jsonResponse({ data: created }, 201);
  },
  { validationMessage: "Dados inválidos." },
);
