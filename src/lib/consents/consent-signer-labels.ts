import type { ConsentSignerRole } from "@/db/schema/enums";

/**
 * pt-BR wording for who signed a TCLE and whether their identity was checked by CPF.
 * Shared by the staff consent list and the signed TCLE PDF; free of server dependencies.
 */
export const CONSENT_SIGNER_ROLE_LABELS: Readonly<Record<ConsentSignerRole, string>> = {
  PATIENT: "Paciente",
  LEGAL_GUARDIAN: "Responsável legal",
};

export const UNVERIFIED_SIGNER_IDENTITY_LABEL = "Identidade não verificada por CPF";

export function formatCpfPtBr(cpf: string | null): string {
  if (cpf === null || cpf.trim().length === 0) {
    return "Não informado";
  }
  const digits = cpf.replace(/\D/g, "");
  if (digits.length !== 11) {
    return cpf.trim();
  }
  return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9, 11)}`;
}

export interface ConsentSignerMetaInput {
  readonly signerName: string;
  readonly signerRole: ConsentSignerRole | null;
  readonly signerCpf: string | null;
  readonly signerIdentityVerified: boolean | null;
}

/** "Assinado por" and CPF rows of the TCLE signature block, flagging an unverified identity. */
export function buildConsentSignerMetaEntries(
  input: ConsentSignerMetaInput,
): ReadonlyArray<{ readonly label: string; readonly value: string }> {
  const roleSuffix =
    input.signerRole === null ? "" : ` (${CONSENT_SIGNER_ROLE_LABELS[input.signerRole]})`;
  const cpfLabel = formatCpfPtBr(input.signerCpf);
  return [
    { label: "Assinado por", value: `${input.signerName.trim()}${roleSuffix}` },
    {
      label: "CPF",
      value:
        input.signerIdentityVerified === false
          ? `${cpfLabel} (${UNVERIFIED_SIGNER_IDENTITY_LABEL})`
          : cpfLabel,
    },
  ];
}
