import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import {
  ClinicalRecordImmutableError,
  ClinicalRecordNotFoundError,
  ClinicalRecordStaleError,
  ClinicalValidationError,
} from "@/lib/clinical/clinical-errors";
import {
  closeEncounter,
  closeEncounterInputSchema,
} from "@/lib/encounters/close-encounter-service";
import { mapEncounterRouteError } from "@/lib/encounters/encounter-service";
import { apiHandler } from "@/lib/http/api-handler";

const NO_STORE = { "Cache-Control": "no-store" } as const;

function problem(status: number, code: string, detail: string): NextResponse {
  return NextResponse.json(
    { type: "about:blank", status, code, detail },
    { status, headers: NO_STORE },
  );
}

/** The clinical record's errors in this route's own shape, then the encounter mapping. */
function mapCloseError(error: unknown): NextResponse | undefined {
  if (
    error instanceof ClinicalRecordStaleError ||
    error instanceof ClinicalRecordImmutableError ||
    error instanceof ClinicalRecordNotFoundError ||
    error instanceof ClinicalValidationError
  ) {
    return problem(error.statusCode, error.code, error.userMessagePtBr);
  }
  return mapEncounterRouteError(error);
}

/**
 * `POST /api/v1/encounters/:id/close`: "Assinar, finalizar e chamar próximo" (spec 03, D10).
 * Signs the draft, suggests the return and finishes in one transaction, then calls the next patient.
 */
export const POST = apiHandler(
  "POST /api/v1/encounters/[id]/close",
  async (
    request: NextRequest,
    context: { params: Promise<{ id: string }> },
  ): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return problem(400, "INVALID_JSON", "Corpo da requisição JSON inválido.");
    }

    const input = closeEncounterInputSchema.parse(body);
    const { id } = await context.params;
    const result = await closeEncounter(
      tenant.scope,
      tenant.actor,
      id,
      input,
      extractRequestClientMetadata(request.headers),
    );
    return NextResponse.json({ data: result }, { status: 200, headers: NO_STORE });
  },
  { mapError: mapCloseError, format: "problem" },
);
