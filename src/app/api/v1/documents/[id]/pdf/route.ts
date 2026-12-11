import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { ZodError } from "zod";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { AuthorizationError } from "@/lib/auth/rbac";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import {
  ClinicalDocumentNotFoundError,
  DocumentRevokedError,
  documentIdParamSchema,
  downloadClinicalDocumentPdf,
} from "@/lib/documents/document-service";
import {
  DocumentPdfIntegrityError,
  DocumentPdfNotStoredError,
} from "@/lib/documents/issued-document-pdf";
import { createDocumentObjectStore } from "@/lib/storage/document-object-store";
import { apiHandler } from "@/lib/http/api-handler";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

interface DocumentPdfRouteContext {
  readonly params: Promise<{ readonly id: string }>;
}

export const GET = apiHandler(
  "GET /api/v1/documents/[id]/pdf",
  async (request: NextRequest, context: DocumentPdfRouteContext): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }
    const { actor, scope } = tenant;

    try {
      const { id } = await context.params;
      const documentId = documentIdParamSchema.parse(id);
      const clientMeta = extractRequestClientMetadata(request.headers);
      const rendered = await downloadClinicalDocumentPdf(
        scope,
        actor,
        documentId,
        clientMeta,
        createDocumentObjectStore(),
      );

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
              message: "Identificador de documento inválido.",
            },
          },
          422,
        );
      }

      if (
        error instanceof ClinicalDocumentNotFoundError ||
        error instanceof DocumentRevokedError ||
        error instanceof DocumentPdfNotStoredError ||
        error instanceof DocumentPdfIntegrityError
      ) {
        return jsonResponse(
          { error: { code: error.code, message: error.userMessagePtBr } },
          error.statusCode,
        );
      }

      throw error;
    }
  },
);
