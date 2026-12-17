import { sql } from "drizzle-orm";
import { parseClinicId } from "@/db/clinic-id";
import type { ClinicId } from "@/db/clinic-id";
import { clinics } from "@/db/schema";
import type { Clinic } from "@/db/schema";
import type { TenantTx } from "@/db/tenant-scope";
import { parseCanonicalHost } from "@/lib/http/canonical-host";
import { privacyNoticeFooterLine } from "@/lib/privacy/privacy-notice-url";
import type { ClinicContactBlock } from "./clinic-contact-block";
import type { ClinicProfile } from "./clinic-profile";

/** What a PDF prints about the clinic that issues it (spec 02, D8). */
export interface ClinicBranding extends ClinicProfile {
  readonly clinicId: ClinicId;
  readonly legalName: string;
  readonly verificationPrefix: string;
}

type AddressFields = Pick<
  Clinic,
  | "addressStreet"
  | "addressNumber"
  | "addressComplement"
  | "addressNeighborhood"
  | "addressCep"
  | "addressUf"
  | "city"
>;

function present(value: string | null): string | null {
  const trimmed = value?.trim() ?? "";
  return trimmed.length > 0 ? trimmed : null;
}

function formatCep(cep: string): string {
  return `${cep.slice(0, 5)}-${cep.slice(5)}`;
}

/**
 * The address line of the PDF header. A clinic copied from the old single-row settings keeps its
 * whole address as free text in `address_street` and prints it as typed; once any structured
 * field is filled, the line is composed from the fields, locality included.
 */
export function formatClinicAddress(clinic: AddressFields): string {
  const street = present(clinic.addressStreet);
  const number = present(clinic.addressNumber);
  const complement = present(clinic.addressComplement);
  const neighborhood = present(clinic.addressNeighborhood);
  const cep = present(clinic.addressCep);
  const uf = present(clinic.addressUf);
  const city = present(clinic.city);

  const isStructured =
    number !== null || complement !== null || neighborhood !== null || cep !== null || uf !== null;
  if (!isStructured) {
    return street ?? city ?? "";
  }

  const parts: string[] = [];
  if (street !== null) {
    parts.push(number !== null ? `${street}, nº ${number}` : street);
  }
  if (complement !== null) parts.push(complement);
  if (neighborhood !== null) parts.push(`Bairro ${neighborhood}`);
  if (city !== null) parts.push(city);
  if (uf !== null) parts.push(uf);
  if (cep !== null) parts.push(`CEP ${formatCep(cep)}`);
  return parts.join(" - ");
}

/** City as printed next to the date of a document, e.g. `Pau Brasil/BA`. */
export function formatClinicCity(clinic: Pick<Clinic, "city" | "addressUf">): string {
  const city = present(clinic.city) ?? "";
  const uf = present(clinic.addressUf);
  return uf !== null && city.length > 0 ? `${city}/${uf}` : city;
}

export function toClinicBranding(clinic: Clinic): ClinicBranding {
  const phone = present(clinic.phone);
  const email = present(clinic.email);
  const cnes = present(clinic.cnes);
  return {
    clinicId: parseClinicId(clinic.id),
    name: clinic.displayName,
    legalName: clinic.legalName,
    cnpj: present(clinic.cnpj) ?? "",
    address: formatClinicAddress(clinic),
    city: formatClinicCity(clinic),
    verificationPrefix: clinic.verificationPrefix,
    privacyNoticeLine: privacyNoticeFooterLine(
      clinic.slug,
      parseCanonicalHost(process.env.CANONICAL_HOST),
    ),
    ...(phone !== null ? { phone } : {}),
    ...(email !== null ? { email } : {}),
    ...(cnes !== null ? { cnes } : {}),
  };
}

export function toClinicContactBlock(branding: ClinicBranding): ClinicContactBlock {
  return {
    clinicName: branding.name,
    address: branding.address,
    city: branding.city,
    phone: branding.phone ?? null,
    email: branding.email ?? null,
    cnpj: branding.cnpj.length > 0 ? branding.cnpj : null,
    cnes: branding.cnes ?? null,
  };
}

/**
 * Branding of the clinic whose scope `tx` runs in: the single source for every PDF renderer
 * (documents, receipt, TCLE, record export). There is no default clinic: only a TenantTx brands.
 */
export async function getClinicBranding(tx: TenantTx): Promise<ClinicBranding> {
  const [clinic] = await tx
    .select()
    .from(clinics)
    .where(sql`${clinics.id} = app_current_clinic_id()`)
    .limit(1);
  if (clinic === undefined) {
    throw new Error("The clinic of the current scope does not exist");
  }
  return toClinicBranding(clinic);
}
