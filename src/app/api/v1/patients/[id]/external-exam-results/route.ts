import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import {
  getExternalExamResultTemplate,
  recordExternalExamResult,
  recordExternalExamResultSchema,
} from "@/lib/clinical/exam-result-values-service";
import { apiHandler } from "@/lib/http/api-handler";
import { patientIdParamSchema } from "@/lib/patients/patient-schemas";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

interface ExternalExamResultsRouteContext {
  readonly params: Promise<{ readonly id: string }>;
}

/** `GET ?examName=`: the empty table of an external result (panel and default ranges). */
export const GET = apiHandler(
  "GET /api/v1/patients/[id]/external-exam-results",
  async (request: NextRequest, context: ExternalExamResultsRouteContext): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }
    const { id } = await context.params;
    const template = await getExternalExamResultTemplate(
      tenant.scope,
      tenant.actor,
      patientIdParamSchema.parse(id),
      {
        examName: request.nextUrl.searchParams.get("examName") ?? "",
      },
    );
    return NextResponse.json({ data: template }, { status: 200, headers: NO_STORE_HEADERS });
  },
  { validationMessage: "Nome do exame inválido." },
);

/**
 * `POST`: "Registrar resultado externo" (spec 04, D4): a result the patient brought without an order
 * of the clinic. Creates the order already received and writes its values in one transaction.
 */
export const POST = apiHandler(
  "POST /api/v1/patients/[id]/external-exam-results",
  async (request: NextRequest, context: ExternalExamResultsRouteContext): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { error: { code: "INVALID_JSON", message: "Corpo da requisição inválido." } },
        { status: 400, headers: NO_STORE_HEADERS },
      );
    }
    const { id } = await context.params;
    const entry = await recordExternalExamResult(
      tenant.scope,
      tenant.actor,
      patientIdParamSchema.parse(id),
      recordExternalExamResultSchema.parse(body),
      extractRequestClientMetadata(request.headers),
    );
    return NextResponse.json({ data: entry }, { status: 201, headers: NO_STORE_HEADERS });
  },
  { validationMessage: "Valores do exame inválidos." },
);
