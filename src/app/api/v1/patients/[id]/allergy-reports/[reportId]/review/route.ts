import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { ZodError } from "zod";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { AuthorizationError } from "@/lib/auth/rbac";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import {
  AllergyReportAlreadyReviewedError,
  AllergyReportNotFoundError,
  reviewAllergyReport,
  reviewAllergyReportSchema,
} from "@/lib/clinical/allergy-report-service";
import { logger } from "@/lib/logger";
import { PatientNotFoundError } from "@/lib/patients/patient-service";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

interface AllergyReportReviewRouteContext {
  readonly params: Promise<{ readonly id: string; readonly reportId: string }>;
}

/** Confirms a patient-reported allergy into recorded allergies, or dismisses it with a reason. */
export async function POST(
  request: NextRequest,
  context: AllergyReportReviewRouteContext,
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
    const { id, reportId } = await context.params;
    const input = reviewAllergyReportSchema.parse(body);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const reviewed = await reviewAllergyReport(scope, actor, id, reportId, input, clientMeta);
    return jsonResponse({ data: reviewed }, 200);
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
            message: error.issues[0]?.message ?? "Dados inválidos.",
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
      error instanceof PatientNotFoundError ||
      error instanceof AllergyReportNotFoundError ||
      error instanceof AllergyReportAlreadyReviewedError
    ) {
      return jsonResponse(
        { error: { code: error.code, message: error.userMessagePtBr } },
        error.statusCode,
      );
    }

    logger.error("Unhandled error in allergy report review API route", {
      route: "POST /api/v1/patients/[id]/allergy-reports/[reportId]/review",
      actorId: actor.userId,
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
    return jsonResponse(
      { error: { code: "INTERNAL_ERROR", message: "Erro interno ao processar a solicitação." } },
      500,
    );
  }
}
