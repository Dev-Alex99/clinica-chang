import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import {
  listObservationSeries,
  observationSeriesOptionsSchema,
} from "@/lib/clinical/observation-series-service";
import type { ObservationSeriesOptions } from "@/lib/clinical/observation-series-service";
import { apiHandler } from "@/lib/http/api-handler";
import { patientIdParamSchema } from "@/lib/patients/patient-schemas";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

interface PatientObservationsRouteContext {
  readonly params: Promise<{ readonly id: string }>;
}

/** `?codes=A,B&category=VITAL&from=ISO&to=ISO`; every filter optional; a bad one is a 422 before the chart opens. */
function seriesOptionsOf(searchParams: URLSearchParams): ObservationSeriesOptions {
  const codes = searchParams.get("codes");
  const category = searchParams.get("category");
  const from = searchParams.get("from");
  const to = searchParams.get("to");
  return observationSeriesOptionsSchema.parse({
    ...(codes === null ? {} : { codes: codes.split(",") }),
    ...(category === null ? {} : { category }),
    ...(from === null ? {} : { from }),
    ...(to === null ? {} : { to }),
  });
}

/**
 * `GET`: the patient's observation series for the "Evolução" tab (spec 04, D3): per code, the
 * current points with origin, author, range and interpretation, and the derived BMI.
 */
export const GET = apiHandler(
  "GET /api/v1/patients/[id]/observations",
  async (request: NextRequest, context: PatientObservationsRouteContext): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }
    const { actor, scope } = tenant;
    const { id } = await context.params;
    const patientId = patientIdParamSchema.parse(id);
    const result = await listObservationSeries(
      scope,
      actor,
      patientId,
      seriesOptionsOf(request.nextUrl.searchParams),
      extractRequestClientMetadata(request.headers),
    );
    return NextResponse.json({ data: result }, { status: 200, headers: NO_STORE_HEADERS });
  },
  { validationMessage: "Filtros de observação inválidos." },
);
