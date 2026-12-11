import type { NextRequest, NextResponse } from "next/server";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import { psychologyJsonResponse } from "@/lib/psychology/psychology-http";
import {
  psychologyRecordIdParamSchema,
  updatePsychologyRecordSchema,
} from "@/lib/psychology/psychology-schemas";
import {
  getPsychologyRecordById,
  updatePsychologyRecord,
} from "@/lib/psychology/psychology-service";
import { apiHandler } from "@/lib/http/api-handler";

interface PsychologyRecordRouteContext {
  readonly params: Promise<{ readonly id: string }>;
}

export const GET = apiHandler(
  "GET /api/v1/psychology-records/[id]",
  async (request: NextRequest, context: PsychologyRecordRouteContext): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }
    const { actor, scope } = tenant;

    const { id } = await context.params;
    const recordId = psychologyRecordIdParamSchema.parse(id);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const record = await getPsychologyRecordById(scope, actor, recordId, clientMeta);

    return psychologyJsonResponse({ data: record }, 200);
  },
  { validationMessage: "Dados inválidos." },
);

export const PATCH = apiHandler(
  "PATCH /api/v1/psychology-records/[id]",
  async (request: NextRequest, context: PsychologyRecordRouteContext): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }
    const { actor, scope } = tenant;

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return psychologyJsonResponse(
        { error: { code: "INVALID_JSON", message: "Corpo da requisição inválido." } },
        400,
      );
    }

    const { id } = await context.params;
    const recordId = psychologyRecordIdParamSchema.parse(id);
    const parsedInput = updatePsychologyRecordSchema.parse(body);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const updated = await updatePsychologyRecord(scope, actor, recordId, parsedInput, clientMeta);

    return psychologyJsonResponse({ data: updated }, 200);
  },
  { validationMessage: "Dados inválidos." },
);
