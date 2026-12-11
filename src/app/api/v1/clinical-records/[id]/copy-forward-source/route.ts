import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { ZodError } from "zod";
import { AuthorizationError } from "@/lib/auth/rbac";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { ChartAccessReasonRequiredError } from "@/lib/clinical/chart-access";
import { ClinicalRecordNotFoundError } from "@/lib/clinical/clinical-errors";
import { getCopyForwardSource } from "@/lib/clinical/copy-forward-service";
import { logger } from "@/lib/logger";
import { PatientNotFoundError } from "@/lib/patients/patient-service";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

interface CopyForwardSourceRouteContext {
  readonly params: Promise<{ readonly id: string }>;
}

/** The copyable sections of the patient's last signed consultation, or `data: null` (spec 03, D7). */
export async function GET(request: NextRequest, context: CopyForwardSourceRouteContext): Promise<NextResponse> {
  const tenant = await requireTenantContext(request);
  if (!tenant.ok) {
    return tenant.response;
  }
  const { actor, scope } = tenant;

  try {
    const { id } = await context.params;
    const source = await getCopyForwardSource(scope, actor, id, extractRequestClientMetadata(request.headers));
    return jsonResponse({ data: source }, 200);
  } catch (error: unknown) {
    if (
      error instanceof AuthorizationError ||
      error instanceof ChartAccessReasonRequiredError ||
      error instanceof ClinicalRecordNotFoundError ||
      error instanceof PatientNotFoundError
    ) {
      return jsonResponse({ error: { code: error.code, message: error.userMessagePtBr } }, error.statusCode);
    }
    if (error instanceof ZodError) {
      return jsonResponse({ error: { code: "VALIDATION_ERROR", message: "Dados inválidos." } }, 422);
    }
    logger.error("Unhandled error in clinical-records/[id]/copy-forward-source API route", {
      route: "GET /api/v1/clinical-records/[id]/copy-forward-source",
      actorId: actor.userId,
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
    return jsonResponse({ error: { code: "INTERNAL_ERROR", message: "Erro interno ao processar a solicitação." } }, 500);
  }
}
