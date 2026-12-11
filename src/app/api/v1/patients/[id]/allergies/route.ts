import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { listPendingAllergyReports } from "@/lib/clinical/allergy-report-service";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import {
  createAllergySchema,
  patchAllergyBodySchema,
  updateAllergySchema,
} from "@/lib/clinical/clinical-schemas";
import {
  createPatientAllergy,
  listPatientAllergies,
  updatePatientAllergy,
} from "@/lib/clinical/allergies-service";
import { ClinicalValidationError } from "@/lib/clinical/clinical-service";
import { patientIdParamSchema } from "@/lib/patients/patient-schemas";
import { apiHandler } from "@/lib/http/api-handler";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

interface PatientAllergiesRouteContext {
  readonly params: Promise<{ readonly id: string }>;
}

export const GET = apiHandler(
  "GET /api/v1/patients/[id]/allergies",
  async (request: NextRequest, context: PatientAllergiesRouteContext): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }
    const { actor, scope } = tenant;

    const { id } = await context.params;
    const patientId = patientIdParamSchema.parse(id);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const allergies = await listPatientAllergies(scope, actor, patientId, clientMeta);
    const patientReported = await listPendingAllergyReports(scope, actor, patientId, clientMeta);

    return jsonResponse({ data: allergies, patientReported }, 200);
  },
  { validationMessage: "Dados inválidos." },
);

export const POST = apiHandler(
  "POST /api/v1/patients/[id]/allergies",
  async (request: NextRequest, context: PatientAllergiesRouteContext): Promise<NextResponse> => {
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
    const parsedInput = createAllergySchema.parse(body);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const created = await createPatientAllergy(scope, actor, patientId, parsedInput, clientMeta);

    return jsonResponse({ data: created }, 201);
  },
  { validationMessage: "Dados inválidos." },
);

export const PATCH = apiHandler(
  "PATCH /api/v1/patients/[id]/allergies",
  async (request: NextRequest, context: PatientAllergiesRouteContext): Promise<NextResponse> => {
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
    const parsedBody = patchAllergyBodySchema.parse(body);
    const targetAllergyId = parsedBody.id ?? parsedBody.allergyId;
    if (targetAllergyId === undefined) {
      throw new ClinicalValidationError("Identificador da alergia é obrigatório.");
    }

    const updatePayload = updateAllergySchema.parse({
      category: parsedBody.category,
      substance: parsedBody.substance,
      reaction: parsedBody.reaction,
      severity: parsedBody.severity,
      status: parsedBody.status,
      verification: parsedBody.verification,
    });

    const clientMeta = extractRequestClientMetadata(request.headers);
    const updated = await updatePatientAllergy(
      scope,
      actor,
      patientId,
      targetAllergyId,
      updatePayload,
      clientMeta,
    );

    return jsonResponse({ data: updated }, 200);
  },
  { validationMessage: "Dados inválidos." },
);
