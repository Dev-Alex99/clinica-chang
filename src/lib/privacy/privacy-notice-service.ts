import { eq } from "drizzle-orm";
import type { AppDatabase } from "@/db";
import { clinics } from "@/db/schema";
import { locateTenantScope } from "@/db/tenant-scope";
import { formatClinicAddress, formatClinicCity } from "@/lib/clinic/clinic-branding";

/** What the public privacy notice of one clinic prints about it (the controller, LGPD art. 9). */
export interface PrivacyNoticeClinic {
  readonly slug: string;
  readonly displayName: string;
  readonly legalName: string;
  readonly cnpj: string | null;
  readonly address: string;
  readonly city: string;
  readonly phone: string | null;
  readonly email: string | null;
  readonly dpoName: string | null;
  readonly dpoEmail: string | null;
  readonly dpoPhone: string | null;
}

const SLUG_FORMAT = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const MAX_SLUG_LENGTH = 60;

function present(value: string | null): string | null {
  const trimmed = value?.trim() ?? "";
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * The privacy notice data of the ACTIVE clinic with this public slug, read in that clinic's own
 * scope (`locate_clinic_by_slug`); `null` for an unknown, malformed or suspended clinic's slug.
 * `database` is the pool to use (tests pass the app-role pool).
 */
export async function getPublicPrivacyNotice(
  rawSlug: string,
  database?: AppDatabase,
): Promise<PrivacyNoticeClinic | null> {
  const slug = rawSlug.trim().toLowerCase();
  if (slug.length === 0 || slug.length > MAX_SLUG_LENGTH || !SLUG_FORMAT.test(slug)) {
    return null;
  }
  const scope = await locateTenantScope("clinicSlug", slug, database);
  if (scope === null) {
    return null;
  }
  return scope.run(async (tx) => {
    const [clinic] = await tx.select().from(clinics).where(eq(clinics.id, scope.clinicId)).limit(1);
    if (clinic === undefined) {
      return null;
    }
    return {
      slug: clinic.slug,
      displayName: clinic.displayName,
      legalName: clinic.legalName,
      cnpj: present(clinic.cnpj),
      address: formatClinicAddress(clinic),
      city: formatClinicCity(clinic),
      phone: present(clinic.phone),
      email: present(clinic.email),
      dpoName: present(clinic.dpoName),
      dpoEmail: present(clinic.dpoEmail),
      dpoPhone: present(clinic.dpoPhone),
    };
  });
}
