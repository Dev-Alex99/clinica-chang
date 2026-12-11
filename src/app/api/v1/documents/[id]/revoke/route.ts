import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import {
  documentIdParamSchema,
  revokeClinicalDocument,
  revokeClinicalDocumentSchema,
} from "@/lib/documents/document-service";
import { apiHandler } from "@/lib/http/api-handler";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

interface DocumentRevokeRouteContext {
  readonly params: Promise<{ readonly id: string }>;
}

export const POST = apiHandler(
  "POST /api/v1/documents/[id]/revoke",
  async (request: NextRequest, context: DocumentRevokeRouteContext): Promise<NextResponse> => {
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
    const documentId = documentIdParamSchema.parse(id);
    const parsedInput = revokeClinicalDocumentSchema.parse(body);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const document = await revokeClinicalDocument(
      scope,
      actor,
      documentId,
      parsedInput,
      clientMeta,
    );

    return jsonResponse({ document }, 200);
  },
  { validationMessage: "Dados inválidos." },
);
