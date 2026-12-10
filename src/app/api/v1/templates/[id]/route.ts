import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { ZodError } from "zod";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { AuthorizationError } from "@/lib/auth/rbac";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import { logger } from "@/lib/logger";
import {
  ClinicalTemplateNotFoundError,
  deleteTemplate,
  templateIdParamSchema,
} from "@/lib/templates/template-service";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

interface TemplateRouteContext {
  readonly params: Promise<{ readonly id: string }>;
}

export async function DELETE(
  request: NextRequest,
  context: TemplateRouteContext,
): Promise<NextResponse> {
  const tenant = await requireTenantContext(request);
  if (!tenant.ok) {
    return tenant.response;
  }
  const { actor, scope } = tenant;

  try {
    const { id } = await context.params;
    const validId = templateIdParamSchema.parse(id);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const result = await deleteTemplate(scope, actor, validId, clientMeta);

    return jsonResponse({ data: result }, 200);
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
            message: "Identificador de modelo inválido.",
          },
        },
        422,
      );
    }

    if (error instanceof ClinicalTemplateNotFoundError) {
      return jsonResponse(
        { error: { code: error.code, message: error.userMessagePtBr } },
        error.statusCode,
      );
    }

    logger.error("Unhandled error in clinical template delete API route", {
      route: "DELETE /api/v1/templates/[id]",
      actorId: actor.userId,
      errorName: error instanceof Error ? error.name : "UnknownError",
    });

    return jsonResponse(
      {
        error: {
          code: "INTERNAL_ERROR",
          message: "Erro interno ao excluir o modelo clínico.",
        },
      },
      500,
    );
  }
}
