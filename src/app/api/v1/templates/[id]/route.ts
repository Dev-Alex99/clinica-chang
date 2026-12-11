import type { NextRequest, NextResponse } from "next/server";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import { invalidJsonResponse, templateErrorResponse, templateJsonResponse } from "@/lib/templates/template-http";
import {
  deleteTemplate,
  templateIdParamSchema,
  updateClinicalTemplateSchema,
  updateTemplate,
} from "@/lib/templates/template-service";

interface TemplateRouteContext {
  readonly params: Promise<{ readonly id: string }>;
}

export async function PATCH(request: NextRequest, context: TemplateRouteContext): Promise<NextResponse> {
  const tenant = await requireTenantContext(request);
  if (!tenant.ok) {
    return tenant.response;
  }
  const { actor, scope } = tenant;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return invalidJsonResponse();
  }

  try {
    const { id } = await context.params;
    const validId = templateIdParamSchema.parse(id);
    const input = updateClinicalTemplateSchema.parse(body);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const updated = await updateTemplate(scope, actor, validId, input, clientMeta);
    return templateJsonResponse({ data: updated }, 200);
  } catch (error: unknown) {
    return templateErrorResponse(error, "PATCH /api/v1/templates/[id]", actor.userId);
  }
}

export async function DELETE(request: NextRequest, context: TemplateRouteContext): Promise<NextResponse> {
  const tenant = await requireTenantContext(request);
  if (!tenant.ok) {
    return tenant.response;
  }
  const { actor, scope } = tenant;

  try {
    const { id } = await context.params;
    const validId = templateIdParamSchema.parse(id);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const result = await deleteTemplate(scope, actor, validId, clientMeta);
    return templateJsonResponse({ data: result }, 200);
  } catch (error: unknown) {
    return templateErrorResponse(error, "DELETE /api/v1/templates/[id]", actor.userId);
  }
}
