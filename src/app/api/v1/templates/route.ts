import type { NextRequest, NextResponse } from "next/server";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import { invalidJsonResponse, templateErrorResponse, templateJsonResponse } from "@/lib/templates/template-http";
import {
  createClinicalTemplateSchema,
  createTemplate,
  listTemplates,
  listTemplatesFilterSchema,
} from "@/lib/templates/template-service";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const tenant = await requireTenantContext(request);
  if (!tenant.ok) {
    return tenant.response;
  }
  const { actor, scope } = tenant;

  try {
    const rawCategory = request.nextUrl.searchParams.get("category");
    const parsedFilter = listTemplatesFilterSchema.parse(
      rawCategory !== null && rawCategory.trim().length > 0 ? { category: rawCategory } : {},
    );
    const clientMeta = extractRequestClientMetadata(request.headers);
    const templates = await listTemplates(scope, actor, parsedFilter, clientMeta);
    return templateJsonResponse({ data: templates }, 200);
  } catch (error: unknown) {
    return templateErrorResponse(error, "GET /api/v1/templates", actor.userId);
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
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
    const parsedInput = createClinicalTemplateSchema.parse(body);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const created = await createTemplate(scope, actor, parsedInput, clientMeta);
    return templateJsonResponse({ data: created }, 201);
  } catch (error: unknown) {
    return templateErrorResponse(error, "POST /api/v1/templates", actor.userId);
  }
}
