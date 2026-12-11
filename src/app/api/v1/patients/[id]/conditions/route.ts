import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import {
  createConditionSchema,
  createPatientCondition,
  listPatientConditions,
  patchConditionSchema,
  updatePatientCondition,
} from "@/lib/clinical/conditions-service";
import { patientIdParamSchema } from "@/lib/patients/patient-schemas";
import { apiHandler } from "@/lib/http/api-handler";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

interface PatientConditionsRouteContext {
  readonly params: Promise<{ readonly id: string }>;
}

export const GET = apiHandler(
  "GET /api/v1/patients/[id]/conditions",
  async (request: NextRequest, context: PatientConditionsRouteContext): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }
    const { actor, scope } = tenant;

    const { id } = await context.params;
    const patientId = patientIdParamSchema.parse(id);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const conditions = await listPatientConditions(scope, actor, patientId, clientMeta);

    return jsonResponse({ data: conditions }, 200);
  },
  { validationMessage: "Dados inválidos." },
);

export const POST = apiHandler(
  "POST /api/v1/patients/[id]/conditions",
  async (request: NextRequest, context: PatientConditionsRouteContext): Promise<NextResponse> => {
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
    const parsedInput = createConditionSchema.parse(body);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const created = await createPatientCondition(scope, actor, patientId, parsedInput, clientMeta);

    return jsonResponse({ data: created }, 201);
  },
  { validationMessage: "Dados inválidos." },
);

export const PATCH = apiHandler(
  "PATCH /api/v1/patients/[id]/conditions",
  async (request: NextRequest, context: PatientConditionsRouteContext): Promise<NextResponse> => {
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
    const parsedInput = patchConditionSchema.parse(body);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const updated = await updatePatientCondition(scope, actor, patientId, parsedInput, clientMeta);

    return jsonResponse({ data: updated }, 200);
  },
  { validationMessage: "Dados inválidos." },
);
