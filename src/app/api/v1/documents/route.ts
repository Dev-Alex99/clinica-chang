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
import {
  DOCUMENT_VALIDATION_MESSAGE,
  handleDocumentRouteError,
  jsonResponse,
} from "@/lib/documents/document-route-errors";
import { documentIssuanceKeySchema } from "@/lib/documents/document-schemas";
import { createDocumentObjectStore } from "@/lib/storage/document-object-store";
import { apiHandler } from "@/lib/http/api-handler";

export const GET = apiHandler(
  "GET /api/v1/documents",
  async (request: NextRequest): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }
    const { actor, scope } = tenant;

    const rawQuery: Record<string, string> = {};
    request.nextUrl.searchParams.forEach((value, key) => {
      rawQuery[key] = value;
    });

    const parsedFilter = listClinicalDocumentsFilterSchema.parse(rawQuery);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const documents = await listClinicalDocuments(scope, actor, parsedFilter, clientMeta);

    return jsonResponse({ data: documents }, 200);
  },
  { mapError: handleDocumentRouteError, validationMessage: DOCUMENT_VALIDATION_MESSAGE },
);

export const POST = apiHandler(
  "POST /api/v1/documents",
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
      return jsonResponse(
        { error: { code: "INVALID_JSON", message: "Corpo da requisição inválido." } },
        400,
      );
    }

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
  },
  { mapError: handleDocumentRouteError, validationMessage: DOCUMENT_VALIDATION_MESSAGE },
);
