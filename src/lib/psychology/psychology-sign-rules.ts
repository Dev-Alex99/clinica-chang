/**
 * What a psychology session needs before it can be signed. A draft is saved with any content;
 * these fields are required only to sign (Resolução CFP nº 01/2009), as in the medical SOAP.
 */
const REQUIRED_TO_SIGN = [
  { field: "demandOrComplaint", label: "Demanda / queixa" },
  { field: "sessionEvolution", label: "Evolução da sessão" },
] as const;

export interface SessionFieldsToSign {
  readonly demandOrComplaint: string;
  readonly sessionEvolution: string;
}

/** The pt-BR message naming only the empty required fields, or `null` when the session can be signed. */
export function missingFieldsToSignMessage(content: SessionFieldsToSign): string | null {
  const missing = REQUIRED_TO_SIGN.filter(({ field }) => content[field].trim().length === 0);
  if (missing.length === 0) {
    return null;
  }
  return `Para assinar, preencha: ${missing.map(({ label }) => label).join(" e ")}.`;
}

/** Signing was refused because a required session field is empty. Mapped to HTTP 422. */
export class PsychologyRecordIncompleteError extends Error {
  public readonly statusCode = 422 as const;
  public readonly code = "PSYCHOLOGY_RECORD_INCOMPLETE" as const;
  public readonly userMessagePtBr: string;

  constructor(recordId: string, userMessagePtBr: string) {
    super(`Psychology record ${recordId} lacks required fields to be signed`);
    this.name = "PsychologyRecordIncompleteError";
    this.userMessagePtBr = userMessagePtBr;
  }
}
