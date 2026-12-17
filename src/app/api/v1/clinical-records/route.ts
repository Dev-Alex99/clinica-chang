import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import {
  createClinicalRecordSchema,
  listClinicalRecordsQuerySchema,
} from "@/lib/clinical/clinical-schemas";
import { createClinicalRecord, listClinicalRecords } from "@/lib/clinical/clinical-service";
import { apiHandler } from "@/lib/http/api-handler";
import { mapRecordAlreadyExists } from "@/lib/http/record-already-exists";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

export const GET = apiHandler(
  "GET /api/v1/clinical-records",
  async (request: NextRequest): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }
    const { actor, scope } = tenant;

    const rawQuery: Record<string, string> = {};
    request.nextUrl.searchParams.forEach((value, key) => {
      rawQuery[key] = value;
    });

    const parsedQuery = listClinicalRecordsQuerySchema.parse(rawQuery);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const records = await listClinicalRecords(scope, actor, parsedQuery, clientMeta);

    return jsonResponse({ data: records }, 200);
  },
  { validationMessage: "Dados inválidos." },
);

export const POST = apiHandler(
  "POST /api/v1/clinical-records",
  async (request: NextRequest): Promise<NextResponse> => {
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

    const parsedInput = createClinicalRecordSchema.parse(body);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const created = await createClinicalRecord(scope, actor, parsedInput, clientMeta);

    return jsonResponse({ data: created }, 201);
  },
  { mapError: mapRecordAlreadyExists, validationMessage: "Dados inválidos." },
);
