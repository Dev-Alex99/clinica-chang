import type { NextRequest, NextResponse } from "next/server";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import { templateJsonResponse } from "@/lib/templates/template-http";
import { duplicateTemplate, templateIdParamSchema } from "@/lib/templates/template-service";
import { apiHandler } from "@/lib/http/api-handler";

interface TemplateRouteContext {
  readonly params: Promise<{ readonly id: string }>;
}

/** Copies a template the actor sees into a new personal template of theirs. */
export const POST = apiHandler(
  "POST /api/v1/templates/[id]/duplicate",
  async (request: NextRequest, context: TemplateRouteContext): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }
    const { actor, scope } = tenant;

    const { id } = await context.params;
    const validId = templateIdParamSchema.parse(id);
    const copy = await duplicateTemplate(
      scope,
      actor,
      validId,
      extractRequestClientMetadata(request.headers),
    );
    return templateJsonResponse({ data: copy }, 201);
  },
);
