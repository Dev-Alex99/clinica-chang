import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import { apiHandler } from "@/lib/http/api-handler";
import {
  getPatientPrivacy,
  recordPatientPrivacy,
  recordPatientPrivacySchema,
} from "@/lib/privacy/patient-privacy-service";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

interface PatientPrivacyRouteContext {
  readonly params: Promise<{ readonly id: string }>;
}

/** The patient's privacy notice acknowledgement and optional consents (reception's ficha). */
export const GET = apiHandler(
  "GET /api/v1/patients/[id]/privacy",
  async (request: NextRequest, context: PatientPrivacyRouteContext): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }
    const { id } = await context.params;
    const clientMeta = extractRequestClientMetadata(request.headers);
    const summary = await getPatientPrivacy(tenant.scope, tenant.actor, id, clientMeta);
    return jsonResponse({ data: summary }, 200);
  },
  { validationMessage: "Paciente inválido." },
);

/** Appends what the patient declared at the reception: acknowledgement, consents, revocations. */
export const POST = apiHandler(
  "POST /api/v1/patients/[id]/privacy",
  async (request: NextRequest, context: PatientPrivacyRouteContext): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }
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
    const input = recordPatientPrivacySchema.parse(body);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const summary = await recordPatientPrivacy(tenant.scope, tenant.actor, id, input, clientMeta);
    return jsonResponse({ data: summary }, 201);
  },
  { validationMessage: "Registro de privacidade inválido." },
);
