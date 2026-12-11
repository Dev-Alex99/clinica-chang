import { specialties } from "./schema";
import type { TenantTx } from "./tenant-scope";

/**
 * DEV-ONLY specialties of clinic nº 1 on top of the template, so the Pediatria and
 * Ginecologia/Obstetrícia forms of spec 04 (OD1) can be tried locally and in the E2E. A clinic gets
 * them in production by choosing the form of a specialty in Configurações (OD4), never from here.
 */
const DEMO_SPECIALTIES = [
  {
    code: "PEDIATRICS",
    namePt: "Pediatria",
    recordDomain: "MEDICAL",
    payloadSchemaKey: "pediatrics_v1",
    defaultDurationMin: 30,
  },
  {
    code: "GYNECOLOGY_OBSTETRICS",
    namePt: "Ginecologia e Obstetrícia",
    recordDomain: "MEDICAL",
    payloadSchemaKey: "gynecology_obstetrics_v1",
    defaultDurationMin: 30,
  },
] as const;

/** Idempotent: a code the clinic already has is left as it is. */
export async function seedDemoSpecialties(tx: TenantTx): Promise<void> {
  await tx
    .insert(specialties)
    .values(DEMO_SPECIALTIES.map((item) => ({ ...item })))
    .onConflictDoNothing({ target: [specialties.clinicId, specialties.code] });
}
