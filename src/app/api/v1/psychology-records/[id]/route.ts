import type { NextRequest, NextResponse } from "next/server";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import { psychologyErrorResponse, psychologyJsonResponse } from "@/lib/psychology/psychology-http";
import {
  psychologyRecordIdParamSchema,
  updatePsychologyRecordSchema,
} from "@/lib/psychology/psychology-schemas";
import { getPsychologyRecordById, updatePsychologyRecord } from "@/lib/psychology/psychology-service";

interface PsychologyRecordRouteContext {
  readonly params: Promise<{ readonly id: string }>;
}

export async function GET(
  request: NextRequest,
  context: PsychologyRecordRouteContext,
): Promise<NextResponse> {
  const tenant = await requireTenantContext(request);
  if (!tenant.ok) {
    return tenant.response;
  }
  const { actor, scope } = tenant;

  try {
    const { id } = await context.params;
    const recordId = psychologyRecordIdParamSchema.parse(id);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const record = await getPsychologyRecordById(scope, actor, recordId, clientMeta);

    return psychologyJsonResponse({ data: record }, 200);
  } catch (error: unknown) {
    return psychologyErrorResponse(
      error,
      "GET /api/v1/psychology-records/[id]",
      actor.userId,
    );
  }
}

export async function PATCH(
  request: NextRequest,
  context: PsychologyRecordRouteContext,
): Promise<NextResponse> {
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

  try {
    const { id } = await context.params;
    const recordId = psychologyRecordIdParamSchema.parse(id);
    const parsedInput = updatePsychologyRecordSchema.parse(body);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const updated = await updatePsychologyRecord(scope, actor, recordId, parsedInput, clientMeta);

    return psychologyJsonResponse({ data: updated }, 200);
  } catch (error: unknown) {
    return psychologyErrorResponse(
      error,
      "PATCH /api/v1/psychology-records/[id]",
      actor.userId,
    );
  }
}
