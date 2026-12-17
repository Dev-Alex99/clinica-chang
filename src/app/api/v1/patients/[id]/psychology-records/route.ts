import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import {
  createPsychologyRecordSchema,
  psychologyPatientIdParamSchema,
} from "@/lib/psychology/psychology-schemas";
import {
  createPsychologyRecord,
  listPatientPsychologyRecords,
} from "@/lib/psychology/psychology-service";
import { apiHandler } from "@/lib/http/api-handler";
import { mapRecordAlreadyExists } from "@/lib/http/record-already-exists";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

interface PatientPsychologyRouteContext {
  readonly params: Promise<{ readonly id: string }>;
}

export const GET = apiHandler(
  "GET /api/v1/patients/[id]/psychology-records",
  async (request: NextRequest, context: PatientPsychologyRouteContext): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }
    const { actor, scope } = tenant;

    const { id } = await context.params;
    const patientId = psychologyPatientIdParamSchema.parse(id);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const records = await listPatientPsychologyRecords(scope, actor, patientId, clientMeta);

    return jsonResponse({ data: records }, 200);
  },
  { validationMessage: "Dados inválidos." },
);

export const POST = apiHandler(
  "POST /api/v1/patients/[id]/psychology-records",
  async (request: NextRequest, context: PatientPsychologyRouteContext): Promise<NextResponse> => {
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
    const patientId = psychologyPatientIdParamSchema.parse(id);
    const parsedInput = createPsychologyRecordSchema.parse(body);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const created = await createPsychologyRecord(scope, actor, patientId, parsedInput, clientMeta);

    return jsonResponse({ data: created }, 201);
  },
  { mapError: mapRecordAlreadyExists, validationMessage: "Dados inválidos." },
);
