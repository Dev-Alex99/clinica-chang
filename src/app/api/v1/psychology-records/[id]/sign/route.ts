import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { ZodError } from "zod";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { AuthorizationError } from "@/lib/auth/rbac";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import { logger } from "@/lib/logger";
import { psychologyRecordIdParamSchema } from "@/lib/psychology/psychology-schemas";
import {
  PsychologyRecordConflictError,
  PsychologyRecordImmutableError,
  PsychologyRecordNotFoundError,
  signPsychologyRecord,
} from "@/lib/psychology/psychology-service";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

interface SignPsychologyRecordRouteContext {
  readonly params: Promise<{ readonly id: string }>;
}

export async function POST(
  request: NextRequest,
  context: SignPsychologyRecordRouteContext,
): Promise<NextResponse> {
  const tenant = await requireTenantContext(request);
  if (!tenant.ok) {
    return tenant.response;
  }
  const { actor, scope } = tenant;

  try {
    const { id } = await context.params;
    const recordId = psychologyRecordIdParamSchema.parse(id);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const signed = await signPsychologyRecord(scope, actor, recordId, clientMeta);

    return jsonResponse({ data: signed }, 200);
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
      error instanceof PsychologyRecordNotFoundError ||
      error instanceof PsychologyRecordImmutableError ||
      error instanceof PsychologyRecordConflictError
    ) {
      return jsonResponse(
        { error: { code: error.code, message: error.userMessagePtBr } },
        error.statusCode,
      );
    }

    logger.error("Unhandled error in sign psychology record API route", {
      route: "POST /api/v1/psychology-records/[id]/sign",
      actorId: actor.userId,
      errorName: error instanceof Error ? error.name : "UnknownError",
    });

    return jsonResponse(
      {
        error: {
          code: "INTERNAL_ERROR",
          message: "Erro interno ao processar a solicitação.",
        },
      },
      500,
    );
  }
}
