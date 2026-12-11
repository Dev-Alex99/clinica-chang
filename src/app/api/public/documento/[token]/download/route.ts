import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { ZodError } from "zod";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import {
  DocumentShareGoneError,
  DocumentSharePinMismatchError,
  downloadSharedDocumentBodySchema,
  downloadSharedDocumentPdf,
} from "@/lib/documents/share-service";
import {
  DocumentPdfIntegrityError,
  DocumentPdfNotStoredError,
} from "@/lib/documents/issued-document-pdf";
import { logger } from "@/lib/logger";
import { PUBLIC_RATE_LIMITS, withTokenRateLimit } from "@/lib/rate-limit/public-route";
import { createDocumentObjectStore } from "@/lib/storage/document-object-store";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

interface PublicDocumentDownloadRouteContext {
  readonly params: Promise<{ readonly token: string }>;
}

async function downloadSharedDocument(
  request: NextRequest,
  context: PublicDocumentDownloadRouteContext,
): Promise<NextResponse> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse(
      { error: { code: "INVALID_JSON", message: "Corpo da requisição inválido." } },
      400,
    );
  }

  try {
    const { token } = await context.params;
    const parsedBody = downloadSharedDocumentBodySchema.parse(body);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const { pdfBytes, filename } = await downloadSharedDocumentPdf(
      token,
      parsedBody.cpfLast4,
      clientMeta,
      createDocumentObjectStore(),
    );

    return new NextResponse(Buffer.from(pdfBytes), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="${filename}"`,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error: unknown) {
    if (error instanceof ZodError) {
      return jsonResponse(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "Informe os 4 últimos dígitos do CPF.",
            details: error.issues.map((issue) => ({
              path: issue.path.join("."),
              message: issue.message,
            })),
          },
        },
        422,
      );
    }

    if (
      error instanceof DocumentShareGoneError ||
      error instanceof DocumentSharePinMismatchError ||
      error instanceof DocumentPdfNotStoredError ||
      error instanceof DocumentPdfIntegrityError
    ) {
      return jsonResponse(
        { error: { code: error.code, message: error.userMessagePtBr } },
        error.statusCode,
      );
    }

    logger.error("Unhandled error in public document share download API route", {
      route: "POST /api/public/documento/[token]/download",
      errorName: error instanceof Error ? error.name : "UnknownError",
    });

    return jsonResponse(
      {
        error: {
          code: "INTERNAL_ERROR",
          message: "Erro interno ao baixar o documento compartilhado.",
        },
      },
      500,
    );
  }
}

export const POST = withTokenRateLimit(
  PUBLIC_RATE_LIMITS.documentShareDownload,
  downloadSharedDocument,
);
