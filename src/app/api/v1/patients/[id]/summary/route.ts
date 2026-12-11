import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { ZodError } from "zod";
import { AuthorizationError } from "@/lib/auth/rbac";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { ChartAccessReasonRequiredError } from "@/lib/clinical/chart-access";
import { getPatientSummary } from "@/lib/clinical/patient-summary-service";
import { EncounterNotFoundError } from "@/lib/encounters/encounter-service";
import { logger } from "@/lib/logger";
import { PatientNotFoundError } from "@/lib/patients/patient-service";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

interface PatientSummaryRouteContext {
  readonly params: Promise<{ readonly id: string }>;
}

/** `GET ?encounterId=`: the patient summary of the workspace header, in one request (spec 03, D4). */
export async function GET(request: NextRequest, context: PatientSummaryRouteContext): Promise<NextResponse> {
  const tenant = await requireTenantContext(request);
  if (!tenant.ok) {
    return tenant.response;
  }
  const { actor, scope } = tenant;

  try {
    const { id } = await context.params;
    const encounterId = request.nextUrl.searchParams.get("encounterId");
    const summary = await getPatientSummary(
      scope,
      actor,
      id,
      encounterId === null ? {} : { encounterId },
      extractRequestClientMetadata(request.headers),
    );
    return jsonResponse({ data: summary }, 200);
  } catch (error: unknown) {
    if (
      error instanceof AuthorizationError ||
      error instanceof ChartAccessReasonRequiredError ||
      error instanceof PatientNotFoundError ||
      error instanceof EncounterNotFoundError
    ) {
      return jsonResponse({ error: { code: error.code, message: error.userMessagePtBr } }, error.statusCode);
    }
    if (error instanceof ZodError) {
      return jsonResponse({ error: { code: "VALIDATION_ERROR", message: "Dados inválidos." } }, 422);
    }
    logger.error("Unhandled error in patients/[id]/summary API route", {
      route: "GET /api/v1/patients/[id]/summary",
      actorId: actor.userId,
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
    return jsonResponse({ error: { code: "INTERNAL_ERROR", message: "Erro interno ao processar a solicitação." } }, 500);
  }
}
