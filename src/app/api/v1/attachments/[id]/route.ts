import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { ZodError } from "zod";
import {
  attachmentIdParamSchema,
  AttachmentNotFoundError,
  AttachmentValidationError,
  downloadAttachment,
} from "@/lib/attachments/attachment-service";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { AuthorizationError } from "@/lib/auth/rbac";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import { logger } from "@/lib/logger";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

interface AttachmentDetailRouteContext {
  readonly params: Promise<{ readonly id: string }>;
}

export async function GET(
  request: NextRequest,
  context: AttachmentDetailRouteContext,
): Promise<NextResponse> {
  const tenant = await requireTenantContext(request);
  if (!tenant.ok) {
    return tenant.response;
  }
  const { actor, scope } = tenant;

  try {
    const { id } = await context.params;
    const attachmentId = attachmentIdParamSchema.parse(id);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const downloaded = await downloadAttachment(scope, actor, attachmentId, clientMeta);

    return new NextResponse(Buffer.from(downloaded.data), {
      status: 200,
      headers: {
        "Content-Type": downloaded.attachment.mimeType,
        "Content-Disposition": `inline; filename="${downloaded.safeFileName}"`,
        "Content-Length": String(downloaded.data.byteLength),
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
        { error: { code: "VALIDATION_ERROR", message: "Identificador de anexo inválido." } },
        422,
      );
    }

    if (error instanceof AttachmentNotFoundError || error instanceof AttachmentValidationError) {
      return jsonResponse(
        { error: { code: error.code, message: error.userMessagePtBr } },
        error.statusCode,
      );
    }

    logger.error("Unhandled error in attachment download API route", {
      route: "GET /api/v1/attachments/[id]",
      actorId: actor.userId,
      errorName: error instanceof Error ? error.name : "UnknownError",
    });

    return jsonResponse(
      {
        error: {
          code: "INTERNAL_ERROR",
          message: "Erro interno ao baixar o anexo.",
        },
      },
      500,
    );
  }
}
