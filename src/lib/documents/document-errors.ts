/** Domain errors of the clinical document service, each with its HTTP status and pt-BR message. */

export class ClinicalDocumentNotFoundError extends Error {
  public readonly statusCode = 404 as const;
  public readonly code = "CLINICAL_DOCUMENT_NOT_FOUND" as const;
  public readonly documentId: string;
  public readonly userMessagePtBr = "Documento clínico não encontrado.";

  constructor(documentId: string) {
    super(`Clinical document ${documentId} not found`);
    this.name = "ClinicalDocumentNotFoundError";
    this.documentId = documentId;
  }
}

export class DocumentRevokedError extends Error {
  public readonly statusCode = 410 as const;
  public readonly code = "DOCUMENT_REVOKED" as const;
  public readonly documentId: string;
  public readonly userMessagePtBr =
    "Este documento foi anulado e não pode mais ser impresso.";

  constructor(documentId: string) {
    super(`Clinical document ${documentId} has been revoked`);
    this.name = "DocumentRevokedError";
    this.documentId = documentId;
  }
}

export class DocumentEncounterNotFoundError extends Error {
  public readonly statusCode = 404 as const;
  public readonly code = "ENCOUNTER_NOT_FOUND" as const;
  public readonly encounterId: string;
  public readonly userMessagePtBr = "Atendimento não encontrado.";

  constructor(encounterId: string) {
    super(`Encounter ${encounterId} not found`);
    this.name = "DocumentEncounterNotFoundError";
    this.encounterId = encounterId;
  }
}

export class DocumentPatientMismatchError extends Error {
  public readonly statusCode = 409 as const;
  public readonly code = "PATIENT_ENCOUNTER_MISMATCH" as const;
  public readonly userMessagePtBr =
    "O paciente informado não corresponde ao atendimento selecionado.";

  constructor() {
    super("Provided patientId does not match encounter.patientId");
    this.name = "DocumentPatientMismatchError";
  }
}
