import { NextResponse } from "next/server";
import {
  PrescriptionIssuanceRejectedError,
  PrescriptionSafetyAckRequiredError,
} from "@/lib/documents/prescription-issuance-policy";

/** HTTP helpers shared by the clinical document routes (single and grouped issuance). */

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

export function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

/** Message of a 422 for an invalid issuance request. */
export const DOCUMENT_VALIDATION_MESSAGE = "Dados inválidos.";

/**
 * The prescription errors that carry more than a code and a message (`apiHandler`'s `mapError`);
 * every other error gets apiHandler's default answer.
 */
export function handleDocumentRouteError(error: unknown): NextResponse | undefined {
  if (error instanceof PrescriptionSafetyAckRequiredError) {
    return jsonResponse(
      { error: { code: error.code, message: error.userMessagePtBr, alerts: error.alerts } },
      error.statusCode,
    );
  }

  if (error instanceof PrescriptionIssuanceRejectedError) {
    // The rejection carries its code, pt-BR message and details (blocked items, groups…).
    return jsonResponse({ error: error.rejection }, error.statusCode);
  }

  return undefined;
}
