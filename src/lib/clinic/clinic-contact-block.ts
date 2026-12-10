import { getClinicProfile } from "@/lib/env";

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
 * The block a renderer prints. The issuing clinic's own data is printed as is: falling back field
 * by field to the environment defaults would print clinic nº 1's CNPJ or address on another
 * clinic's document. Only a caller that passes no clinic at all gets the defaults.
 */
export function normalizeClinicContactBlock(clinic?: ClinicContactBlock): ClinicContactBlock {
  if (clinic === undefined) {
    const defaults = getClinicProfile();
    return {
      clinicName: defaults.name,
      address: defaults.address,
      city: defaults.city,
      phone: optional(defaults.phone),
      email: optional(defaults.email),
      cnpj: optional(defaults.cnpj),
      cnes: optional(defaults.cnes),
    };
  }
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
