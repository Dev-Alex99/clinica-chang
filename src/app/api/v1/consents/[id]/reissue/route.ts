import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { ZodError } from "zod";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { AuthorizationError } from "@/lib/auth/rbac";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import { reissueConsentTerm } from "@/lib/consents/consent-reissue";
import {
  consentIdParamSchema,
  ConsentTermConflictError,
  ConsentTermNotFoundError,
} from "@/lib/consents/consent-service";
import { logger } from "@/lib/logger";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

interface ConsentReissueRouteContext {
  readonly params: Promise<{ readonly id: string }>;
}

/** Issues a new signing link for a TCLE blocked by failed identity checks. */
export async function POST(
  request: NextRequest,
  context: ConsentReissueRouteContext,
): Promise<NextResponse> {
  const tenant = await requireTenantContext(request);
  if (!tenant.ok) {
    return tenant.response;
  }
  const { actor, scope } = tenant;

  try {
    const { id } = await context.params;
    const consentId = consentIdParamSchema.parse(id);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const created = await reissueConsentTerm(scope, actor, consentId, clientMeta);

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
      error instanceof ConsentTermNotFoundError ||
      error instanceof ConsentTermConflictError
    ) {
      return jsonResponse(
        { error: { code: error.code, message: error.userMessagePtBr } },
        error.statusCode,
      );
    }

    logger.error("Unhandled error in consent reissue API route", {
      route: "POST /api/v1/consents/[id]/reissue",
      actorId: actor.userId,
      errorName: error instanceof Error ? error.name : "UnknownError",
    });

    return jsonResponse(
      {
        error: {
          code: "INTERNAL_ERROR",
          message: "Erro interno ao gerar um novo link do termo de consentimento.",
        },
      },
      500,
    );
  }
}
