import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { ZodError } from "zod";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { AuthorizationError } from "@/lib/auth/rbac";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import {
  ClinicalDocumentNotFoundError,
  documentIdParamSchema,
} from "@/lib/documents/document-service";
import {
  createDocumentShareLink,
  createDocumentShareLinkOptionsSchema,
  DocumentRevokedError,
  DocumentShareMissingCpfError,
} from "@/lib/documents/share-service";
import { logger } from "@/lib/logger";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

interface DocumentShareRouteContext {
  readonly params: Promise<{ readonly id: string }>;
}

export async function POST(
  request: NextRequest,
  context: DocumentShareRouteContext,
): Promise<NextResponse> {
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

  try {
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
            message: "Dados inválidos.",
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
      error instanceof ClinicalDocumentNotFoundError ||
      error instanceof DocumentRevokedError ||
      error instanceof DocumentShareMissingCpfError
    ) {
      return jsonResponse(
        { error: { code: error.code, message: error.userMessagePtBr } },
        error.statusCode,
      );
    }

    logger.error("Unhandled error in document share creation API route", {
      route: "POST /api/v1/documents/[id]/share",
      actorId: actor.userId,
      errorName: error instanceof Error ? error.name : "UnknownError",
    });

    return jsonResponse(
      {
        error: {
          code: "INTERNAL_ERROR",
          message: "Erro interno ao gerar o link de compartilhamento.",
        },
      },
      500,
    );
  }
}
