import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { listLatestVitalSigns } from "@/lib/clinical/vital-signs-service";
import { patientIdParamSchema } from "@/lib/patients/patient-schemas";
import { apiHandler } from "@/lib/http/api-handler";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

interface PatientVitalSignsRouteContext {
  readonly params: Promise<{ readonly id: string }>;
}

/** `GET`: the latest value of each vital sign of the patient, with its date, and the BMI. */
export const GET = apiHandler(
  "GET /api/v1/patients/[id]/vital-signs",
  async (request: NextRequest, context: PatientVitalSignsRouteContext): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }
    const { actor, scope } = tenant;
    const { id } = await context.params;
    const patientId = patientIdParamSchema.parse(id);
    const latest = await listLatestVitalSigns(
      scope,
      actor,
      patientId,
      extractRequestClientMetadata(request.headers),
    );
    return NextResponse.json({ data: latest }, { status: 200, headers: NO_STORE_HEADERS });
  },
  { validationMessage: "Dados inválidos." },
);
