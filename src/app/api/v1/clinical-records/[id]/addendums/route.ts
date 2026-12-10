import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { ZodError } from "zod";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { AuthorizationError } from "@/lib/auth/rbac";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import {
  clinicalRecordIdParamSchema,
  createAddendumSchema,
} from "@/lib/clinical/clinical-schemas";
import {
  addClinicalRecordAddendum,
  ClinicalRecordNotFoundError,
  ClinicalValidationError,
} from "@/lib/clinical/clinical-service";
import { logger } from "@/lib/logger";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

interface AddendumsRouteContext {
  readonly params: Promise<{ readonly id: string }>;
}

export async function POST(
  request: NextRequest,
  context: AddendumsRouteContext,
): Promise<NextResponse> {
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

  try {
    const { id } = await context.params;
    const recordId = clinicalRecordIdParamSchema.parse(id);
    const parsedInput = createAddendumSchema.parse(body);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const created = await addClinicalRecordAddendum(
      scope,
      actor,
      recordId,
      parsedInput,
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
      error instanceof ClinicalRecordNotFoundError ||
      error instanceof ClinicalValidationError
    ) {
      return jsonResponse(
        { error: { code: error.code, message: error.userMessagePtBr } },
        error.statusCode,
      );
    }

    logger.error("Unhandled error in clinical-records/[id]/addendums API route", {
      route: "POST /api/v1/clinical-records/[id]/addendums",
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
