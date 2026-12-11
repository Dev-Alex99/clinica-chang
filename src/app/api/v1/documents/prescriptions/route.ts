import type { NextRequest, NextResponse } from "next/server";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { handleDocumentRouteError, jsonResponse } from "@/lib/documents/document-route-errors";
import { issuePrescriptionsSchema } from "@/lib/documents/document-schemas";
import { issuePrescriptions } from "@/lib/documents/prescription-batch-issuance";
import { createDocumentObjectStore } from "@/lib/storage/document-object-store";

/**
 * Issues every prescription of the consultation at once: one document per printed form
 * (spec 03, D9), all or none. Answers 201 with the documents in print order.
 */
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
    return jsonResponse({ error: { code: "INVALID_JSON", message: "Corpo da requisição inválido." } }, 400);
  }

  try {
    const parsedInput = issuePrescriptionsSchema.parse(body);
    const created = await issuePrescriptions(
      scope,
      actor,
      parsedInput,
      extractRequestClientMetadata(request.headers),
      createDocumentObjectStore(),
    );
    return jsonResponse({ data: created }, 201);
  } catch (error: unknown) {
    return handleDocumentRouteError(error, "POST /api/v1/documents/prescriptions", actor.userId);
  }
}
