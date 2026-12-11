import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { ZodError } from "zod";
import { AuthorizationError } from "@/lib/auth/rbac";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { ChartAccessReasonRequiredError } from "@/lib/clinical/chart-access";
import { ClinicalRecordNotFoundError } from "@/lib/clinical/clinical-errors";
import { getCopyForwardSource } from "@/lib/clinical/copy-forward-service";
import { PatientNotFoundError } from "@/lib/patients/patient-service";
import { apiHandler } from "@/lib/http/api-handler";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

interface CopyForwardSourceRouteContext {
  readonly params: Promise<{ readonly id: string }>;
}

/** The copyable sections of the patient's last signed consultation, or `data: null` (spec 03, D7). */
export const GET = apiHandler(
  "GET /api/v1/clinical-records/[id]/copy-forward-source",
  async (request: NextRequest, context: CopyForwardSourceRouteContext): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }
    const { actor, scope } = tenant;

    try {
      const { id } = await context.params;
      const source = await getCopyForwardSource(
        scope,
        actor,
        id,
        extractRequestClientMetadata(request.headers),
      );
      return jsonResponse({ data: source }, 200);
    } catch (error: unknown) {
      if (
        error instanceof AuthorizationError ||
        error instanceof ChartAccessReasonRequiredError ||
        error instanceof ClinicalRecordNotFoundError ||
        error instanceof PatientNotFoundError
      ) {
        return jsonResponse(
          { error: { code: error.code, message: error.userMessagePtBr } },
          error.statusCode,
        );
      }
      if (error instanceof ZodError) {
        return jsonResponse(
          { error: { code: "VALIDATION_ERROR", message: "Dados inválidos." } },
          422,
        );
      }
      throw error;
    }
  },
);
