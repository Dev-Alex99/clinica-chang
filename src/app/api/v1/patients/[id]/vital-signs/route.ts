import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { ZodError } from "zod";
import { AuthorizationError } from "@/lib/auth/rbac";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { listLatestVitalSigns } from "@/lib/clinical/vital-signs-service";
import { logger } from "@/lib/logger";
import { patientIdParamSchema } from "@/lib/patients/patient-schemas";
import { PatientNotFoundError } from "@/lib/patients/patient-service";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

interface PatientVitalSignsRouteContext {
  readonly params: Promise<{ readonly id: string }>;
}

/** `GET`: the latest value of each vital sign of the patient, with its date, and the BMI. */
export async function GET(request: NextRequest, context: PatientVitalSignsRouteContext): Promise<NextResponse> {
  const tenant = await requireTenantContext(request);
  if (!tenant.ok) {
    return tenant.response;
  }
  const { actor, scope } = tenant;

  try {
    const { id } = await context.params;
    const patientId = patientIdParamSchema.parse(id);
    const latest = await listLatestVitalSigns(scope, actor, patientId, extractRequestClientMetadata(request.headers));
    return jsonResponse({ data: latest }, 200);
  } catch (error: unknown) {
    if (error instanceof AuthorizationError || error instanceof PatientNotFoundError) {
      return jsonResponse({ error: { code: error.code, message: error.userMessagePtBr } }, error.statusCode);
    }
    if (error instanceof ZodError) {
      return jsonResponse({ error: { code: "VALIDATION_ERROR", message: "Dados inválidos." } }, 422);
    }
    logger.error("Unhandled error in patients/[id]/vital-signs API route", {
      route: "GET /api/v1/patients/[id]/vital-signs",
      actorId: actor.userId,
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
    return jsonResponse({ error: { code: "INTERNAL_ERROR", message: "Erro interno ao processar a solicitação." } }, 500);
  }
}
