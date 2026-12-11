import type { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import {
  createClinicalDocument,
  createClinicalDocumentSchema,
  listClinicalDocuments,
  listClinicalDocumentsFilterSchema,
} from "@/lib/documents/document-service";
import { handleDocumentRouteError, jsonResponse } from "@/lib/documents/document-route-errors";
import { documentIssuanceKeySchema } from "@/lib/documents/document-schemas";
import { createDocumentObjectStore } from "@/lib/storage/document-object-store";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const tenant = await requireTenantContext(request);
  if (!tenant.ok) {
    return tenant.response;
  }
  const { actor, scope } = tenant;

  try {
    const rawQuery: Record<string, string> = {};
    request.nextUrl.searchParams.forEach((value, key) => {
      rawQuery[key] = value;
    });

    const parsedFilter = listClinicalDocumentsFilterSchema.parse(rawQuery);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const documents = await listClinicalDocuments(scope, actor, parsedFilter, clientMeta);

    return jsonResponse({ data: documents }, 200);
  } catch (error: unknown) {
    return handleDocumentRouteError(error, "GET /api/v1/documents", actor.userId);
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
    return jsonResponse(
      { error: { code: "INVALID_JSON", message: "Corpo da requisição inválido." } },
      400,
    );
  }

  try {
    documentIssuanceKeySchema.parse(body);
    const parsedInput = createClinicalDocumentSchema.parse(body);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const created = await createClinicalDocument(
      scope,
      actor,
      parsedInput,
      clientMeta,
      createDocumentObjectStore(),
    );

    return jsonResponse({ data: created }, 201);
  } catch (error: unknown) {
    return handleDocumentRouteError(error, "POST /api/v1/documents", actor.userId);
  }
}
