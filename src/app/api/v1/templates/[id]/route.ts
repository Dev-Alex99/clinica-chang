import type { NextRequest, NextResponse } from "next/server";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import { invalidJsonResponse, templateJsonResponse } from "@/lib/templates/template-http";
import {
  deleteTemplate,
  templateIdParamSchema,
  updateClinicalTemplateSchema,
  updateTemplate,
} from "@/lib/templates/template-service";
import { apiHandler } from "@/lib/http/api-handler";

interface TemplateRouteContext {
  readonly params: Promise<{ readonly id: string }>;
}

export const PATCH = apiHandler(
  "PATCH /api/v1/templates/[id]",
  async (request: NextRequest, context: TemplateRouteContext): Promise<NextResponse> => {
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

    const { id } = await context.params;
    const validId = templateIdParamSchema.parse(id);
    const input = updateClinicalTemplateSchema.parse(body);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const updated = await updateTemplate(scope, actor, validId, input, clientMeta);
    return templateJsonResponse({ data: updated }, 200);
  },
);

export const DELETE = apiHandler(
  "DELETE /api/v1/templates/[id]",
  async (request: NextRequest, context: TemplateRouteContext): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }
    const { actor, scope } = tenant;

    const { id } = await context.params;
    const validId = templateIdParamSchema.parse(id);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const result = await deleteTemplate(scope, actor, validId, clientMeta);
    return templateJsonResponse({ data: result }, 200);
  },
);
