/** The clinic block of the receipt and TCLE renderers, which take absent fields as `null`. */
export interface ClinicContactBlock {
  readonly clinicName: string;
  readonly address: string;
  readonly city: string;
  readonly phone: string | null;
  readonly email: string | null;
  readonly cnpj: string | null;
  readonly cnes: string | null;
}

function optional(value: string | null | undefined): string | null {
  const trimmed = value?.trim() ?? "";
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * The block a renderer prints: the issuing clinic's own data, as is. There is no default clinic, so
 * one clinic's CNPJ or address can never be printed on another clinic's document.
 */
export function normalizeClinicContactBlock(clinic: ClinicContactBlock): ClinicContactBlock {
  return {
    clinicName: clinic.clinicName.trim(),
    address: clinic.address.trim(),
    city: clinic.city.trim(),
    phone: optional(clinic.phone),
    email: optional(clinic.email),
    cnpj: optional(clinic.cnpj),
    cnes: optional(clinic.cnes),
  };
}
