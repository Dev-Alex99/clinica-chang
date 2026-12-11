import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { ZodError } from "zod";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { AuthorizationError } from "@/lib/auth/rbac";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import { ClinicalRecordNotFoundError, ClinicalValidationError } from "@/lib/clinical/clinical-errors";
import { promoteRecordCodeSchema, promoteRecordCodeToProblem } from "@/lib/clinical/promote-condition-service";
import { logger } from "@/lib/logger";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

interface PromoteCodeRouteContext {
  readonly params: Promise<{ readonly id: string }>;
}

/**
 * Promotes a code of the prontuário to an active problem of the patient (spec 03, D4): 201 with
 * the new problem, or 200 with the active problem that already has the code.
 */
export async function POST(request: NextRequest, context: PromoteCodeRouteContext): Promise<NextResponse> {
  const tenant = await requireTenantContext(request);
  if (!tenant.ok) {
    return tenant.response;
  }
  const { actor, scope } = tenant;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: { code: "INVALID_JSON", message: "Corpo da requisição inválido." } }, 400);
  }

  try {
    const { id } = await context.params;
    const clientMeta = extractRequestClientMetadata(request.headers);
    const { condition, created } = await promoteRecordCodeToProblem(
      scope,
      actor,
      id,
      promoteRecordCodeSchema.parse(body),
      clientMeta,
    );
    return jsonResponse({ data: condition, created }, created ? 201 : 200);
  } catch (error: unknown) {
    if (error instanceof ZodError) {
      return jsonResponse(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "Dados inválidos.",
            details: error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })),
          },
        },
        422,
      );
    }
    if (
      error instanceof AuthorizationError ||
      error instanceof ClinicalRecordNotFoundError ||
      error instanceof ClinicalValidationError
    ) {
      return jsonResponse({ error: { code: error.code, message: error.userMessagePtBr } }, error.statusCode);
    }

    logger.error("Unhandled error in clinical-records/[id]/promote-code API route", {
      route: "POST /api/v1/clinical-records/[id]/promote-code",
      actorId: actor.userId,
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
    return jsonResponse({ error: { code: "INTERNAL_ERROR", message: "Erro interno ao processar a solicitação." } }, 500);
  }
}
