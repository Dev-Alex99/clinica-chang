import type { NextRequest, NextResponse } from "next/server";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import { templateJsonResponse } from "@/lib/templates/template-http";
import { shareTemplate, templateIdParamSchema } from "@/lib/templates/template-service";
import { apiHandler } from "@/lib/http/api-handler";

interface TemplateRouteContext {
  readonly params: Promise<{ readonly id: string }>;
}

/** Shares one of the author's personal templates with the clinic (a `CLINIC` copy). */
export const POST = apiHandler(
  "POST /api/v1/templates/[id]/share",
  async (request: NextRequest, context: TemplateRouteContext): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }
    const { actor, scope } = tenant;

    const { id } = await context.params;
    const validId = templateIdParamSchema.parse(id);
    const shared = await shareTemplate(
      scope,
      actor,
      validId,
      extractRequestClientMetadata(request.headers),
    );
    return templateJsonResponse({ data: shared }, 201);
  },
);
