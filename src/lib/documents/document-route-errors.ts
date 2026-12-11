import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { AuthorizationError } from "@/lib/auth/rbac";
import {
  ClinicalDocumentNotFoundError,
  DocumentEncounterNotFoundError,
  DocumentPatientMismatchError,
} from "@/lib/documents/document-errors";
import { IssuanceRequestConflictError } from "@/lib/documents/document-issuance-requests";
import {
  PrescriptionIssuanceRejectedError,
  PrescriptionSafetyAckRequiredError,
} from "@/lib/documents/prescription-issuance-policy";
import { logger } from "@/lib/logger";
import { PatientNotFoundError } from "@/lib/patients/patient-service";

/** HTTP mapping shared by the clinical document routes (single and grouped issuance). */

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

export function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

export function handleDocumentRouteError(
  error: unknown,
  route: string,
  actorId: string,
): NextResponse {
  if (error instanceof AuthorizationError) {
    return jsonResponse(
      { error: { code: error.code, message: error.userMessagePtBr } },
      error.statusCode,
    );
  }

  if (error instanceof ZodError) {
    return jsonResponse(
      {
        error: {
          code: "VALIDATION_ERROR",
          message: "Dados inválidos.",
          details: error.issues.map((issue) => ({
            path: issue.path.join("."),
            message: issue.message,
          })),
        },
      },
      422,
    );
  }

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

  if (
    error instanceof ClinicalDocumentNotFoundError ||
    error instanceof DocumentEncounterNotFoundError ||
    error instanceof DocumentPatientMismatchError ||
    error instanceof IssuanceRequestConflictError ||
    error instanceof PatientNotFoundError
  ) {
    return jsonResponse(
      { error: { code: error.code, message: error.userMessagePtBr } },
      error.statusCode,
    );
  }

  logger.error("Unhandled error in clinical documents API route", {
    route,
    actorId,
    errorName: error instanceof Error ? error.name : "UnknownError",
  });

  return jsonResponse(
    {
      error: {
        code: "INTERNAL_ERROR",
        message: "Erro interno ao processar a solicitação.",
      },
    },
    500,
  );
}
