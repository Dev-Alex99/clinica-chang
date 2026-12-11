import type { NextRequest, NextResponse } from "next/server";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import { invalidJsonResponse, templateJsonResponse } from "@/lib/templates/template-http";
import {
  createClinicalTemplateSchema,
  createTemplate,
  listTemplates,
  listTemplatesFilterSchema,
} from "@/lib/templates/template-service";
import { apiHandler } from "@/lib/http/api-handler";

export const GET = apiHandler(
  "GET /api/v1/templates",
  async (request: NextRequest): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }
    const { actor, scope } = tenant;

    const rawCategory = request.nextUrl.searchParams.get("category");
    const parsedFilter = listTemplatesFilterSchema.parse(
      rawCategory !== null && rawCategory.trim().length > 0 ? { category: rawCategory } : {},
    );
    const clientMeta = extractRequestClientMetadata(request.headers);
    const templates = await listTemplates(scope, actor, parsedFilter, clientMeta);
    return templateJsonResponse({ data: templates }, 200);
  },
);

export const POST = apiHandler(
  "POST /api/v1/templates",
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
      return invalidJsonResponse();
    }

    const parsedInput = createClinicalTemplateSchema.parse(body);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const created = await createTemplate(scope, actor, parsedInput, clientMeta);
    return templateJsonResponse({ data: created }, 201);
  },
);
