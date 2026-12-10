import { eq } from "drizzle-orm";
import { clinicSettings, patients, professionals, users } from "@/db/schema";
import type { DbOrTx } from "@/lib/audit/audit-service";
import { getClinicProfile } from "@/lib/env";
import type { ClinicProfile } from "@/lib/env";
import type { RenderClinicalDocumentPdfInput } from "./pdf-renderer";

export type RenderPatient = RenderClinicalDocumentPdfInput["patient"];
export type RenderProfessional = RenderClinicalDocumentPdfInput["professional"];

/**
 * Loads live clinic profile settings from `clinic_settings` (`id = 'default'`)
 * and merges non-empty fields over `getClinicProfile()` env defaults. Read when a
 * PDF is rendered (issue or legacy backfill) and for the shared-link page, never
 * on download.
 */
export async function resolveEffectiveClinicProfile(dbOrTx: DbOrTx): Promise<ClinicProfile> {
  const defaults = getClinicProfile();
  const [settings] = await dbOrTx
    .select()
    .from(clinicSettings)
    .where(eq(clinicSettings.id, "default"))
    .limit(1);

  if (settings === undefined) {
    return defaults;
  }

  const pickRequired = (value: string | null | undefined, fallback: string): string => {
    const trimmed = value?.trim() ?? "";
    return trimmed.length > 0 ? trimmed : fallback;
  };

  const pickOptional = (
    value: string | null | undefined,
    fallback: string | undefined,
  ): string | undefined => {
    const trimmed = value?.trim() ?? "";
    return trimmed.length > 0 ? trimmed : fallback;
  };

  const phone = pickOptional(settings.phone, defaults.phone);
  const email = pickOptional(settings.email, defaults.email);
  const cnes = pickOptional(settings.cnes, defaults.cnes);

  return {
    name: pickRequired(settings.clinicName, defaults.name),
    address: pickRequired(settings.address, defaults.address),
    city: pickRequired(settings.city, defaults.city),
    cnpj: pickRequired(settings.cnpj, defaults.cnpj),
    ...(phone !== undefined ? { phone } : {}),
    ...(email !== undefined ? { email } : {}),
    ...(cnes !== undefined ? { cnes } : {}),
  };
}

export async function loadRenderPatient(
  dbOrTx: DbOrTx,
  patientId: string,
): Promise<RenderPatient | undefined> {
  const [row] = await dbOrTx
    .select({
      fullName: patients.fullName,
      socialName: patients.socialName,
      cpf: patients.cpf,
      birthDate: patients.birthDate,
      biologicalSex: patients.biologicalSex,
      addressStreet: patients.addressStreet,
      addressNumber: patients.addressNumber,
      addressComplement: patients.addressComplement,
      addressNeighborhood: patients.addressNeighborhood,
      addressCity: patients.addressCity,
      addressUf: patients.addressUf,
      addressCep: patients.addressCep,
    })
    .from(patients)
    .where(eq(patients.id, patientId))
    .limit(1);
  return row;
}

export async function loadRenderProfessional(
  dbOrTx: DbOrTx,
  professionalId: string,
): Promise<RenderProfessional | undefined> {
  const [row] = await dbOrTx
    .select({
      fullName: users.fullName,
      email: users.email,
      phone: users.phone,
      signatureTitlePt: professionals.signatureTitlePt,
      councilType: professionals.councilType,
      councilNumber: professionals.councilNumber,
      councilUf: professionals.councilUf,
      rqeNumber: professionals.rqeNumber,
    })
    .from(professionals)
    .innerJoin(users, eq(professionals.userId, users.id))
    .where(eq(professionals.id, professionalId))
    .limit(1);
  return row;
}
