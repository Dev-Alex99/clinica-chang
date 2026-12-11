import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import {
  createOnboardingLink,
  createOnboardingLinkSchema,
  listOnboardingLinks,
} from "@/lib/onboarding/onboarding-service";
import { apiHandler } from "@/lib/http/api-handler";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

export const GET = apiHandler(
  "GET /api/v1/onboarding-links",
  async (request: NextRequest): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }
    const { actor, scope } = tenant;

    const links = await listOnboardingLinks(scope, actor);
    return jsonResponse({ data: links }, 200);
  },
  { validationMessage: "Dados inválidos." },
);

export const POST = apiHandler(
  "POST /api/v1/onboarding-links",
  async (request: NextRequest): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }
    const { actor, scope } = tenant;

    let body: unknown = {};
    const rawText = await request.text();
    if (rawText.trim().length > 0) {
      try {
        body = JSON.parse(rawText);
      } catch {
        return jsonResponse(
          { error: { code: "INVALID_JSON", message: "Corpo da requisição inválido." } },
          400,
        );
      }
    }

    const parsedInput = createOnboardingLinkSchema.parse(body);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const created = await createOnboardingLink(scope, actor, parsedInput, clientMeta);

    return jsonResponse({ data: created }, 201);
  },
  { validationMessage: "Dados inválidos." },
);
