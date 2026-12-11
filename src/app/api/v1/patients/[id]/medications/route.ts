import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import {
  createMedicationSchema,
  createPatientMedication,
  listPatientMedications,
  patchMedicationSchema,
  updatePatientMedication,
} from "@/lib/clinical/medications-service";
import { patientIdParamSchema } from "@/lib/patients/patient-schemas";
import { apiHandler } from "@/lib/http/api-handler";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

interface PatientMedicationsRouteContext {
  readonly params: Promise<{ readonly id: string }>;
}

export const GET = apiHandler(
  "GET /api/v1/patients/[id]/medications",
  async (request: NextRequest, context: PatientMedicationsRouteContext): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }
    const { actor, scope } = tenant;

    const { id } = await context.params;
    const patientId = patientIdParamSchema.parse(id);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const medications = await listPatientMedications(scope, actor, patientId, clientMeta);

    return jsonResponse({ data: medications }, 200);
  },
  { validationMessage: "Dados inválidos." },
);

export const POST = apiHandler(
  "POST /api/v1/patients/[id]/medications",
  async (request: NextRequest, context: PatientMedicationsRouteContext): Promise<NextResponse> => {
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

    const { id } = await context.params;
    const patientId = patientIdParamSchema.parse(id);
    const parsedInput = createMedicationSchema.parse(body);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const created = await createPatientMedication(scope, actor, patientId, parsedInput, clientMeta);

    return jsonResponse({ data: created }, 201);
  },
  { validationMessage: "Dados inválidos." },
);

export const PATCH = apiHandler(
  "PATCH /api/v1/patients/[id]/medications",
  async (request: NextRequest, context: PatientMedicationsRouteContext): Promise<NextResponse> => {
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

    const { id } = await context.params;
    const patientId = patientIdParamSchema.parse(id);
    const parsedInput = patchMedicationSchema.parse(body);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const updated = await updatePatientMedication(scope, actor, patientId, parsedInput, clientMeta);

    return jsonResponse({ data: updated }, 200);
  },
  { validationMessage: "Dados inválidos." },
);
