import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import {
  clinicalRecordIdParamSchema,
  updateClinicalRecordSchema,
} from "@/lib/clinical/clinical-schemas";
import { getClinicalRecordById, updateClinicalRecord } from "@/lib/clinical/clinical-service";
import { apiHandler } from "@/lib/http/api-handler";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

interface ClinicalRecordRouteContext {
  readonly params: Promise<{ readonly id: string }>;
}

export const GET = apiHandler(
  "GET /api/v1/clinical-records/[id]",
  async (request: NextRequest, context: ClinicalRecordRouteContext): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }
    const { actor, scope } = tenant;

    const { id } = await context.params;
    const recordId = clinicalRecordIdParamSchema.parse(id);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const record = await getClinicalRecordById(scope, actor, recordId, clientMeta);

    return jsonResponse({ data: record }, 200);
  },
  { validationMessage: "Dados inválidos." },
);

export const PATCH = apiHandler(
  "PATCH /api/v1/clinical-records/[id]",
  async (request: NextRequest, context: ClinicalRecordRouteContext): Promise<NextResponse> => {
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
    const recordId = clinicalRecordIdParamSchema.parse(id);
    const parsedInput = updateClinicalRecordSchema.parse(body);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const updated = await updateClinicalRecord(scope, actor, recordId, parsedInput, clientMeta);

    return jsonResponse({ data: updated }, 200);
  },
  { validationMessage: "Dados inválidos." },
);
