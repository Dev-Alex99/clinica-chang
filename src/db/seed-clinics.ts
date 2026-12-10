import { and, eq } from "drizzle-orm";
import { hashPassword } from "../lib/auth/password";
import { addClinicMember } from "../lib/platform/clinic-operations";
import { provisionClinic } from "../lib/platform/clinic-provisioning";
import { seedClinicTemplate } from "../lib/platform/clinic-template";
import { LEGACY_CLINIC_ID, parseClinicId } from "./clinic-id";
import type { ClinicId } from "./clinic-id";
import type { AppDatabase } from "./index";
import { clinics, professionalSpecialties, professionals, specialties, users } from "./schema";
import { seedDemoWorkingHours } from "./seed-demo-support";
import { createTenantScope } from "./tenant-scope";

/** The second clinic of the dev seed, fixed so local tests and E2E can name it. */
export const DEMO_CLINIC_ID: ClinicId = parseClinicId("00000000-0000-7000-8000-000000000002");

// DEV-ONLY credentials — NEVER used in production (the seed only runs them outside production).
const DEMO_CLINIC_ADMIN = {
  email: "admin@clinicademo.local",
  fullName: "Dra. Helena Prado",
  devPassword: "DevOnly!DemoAdmin2026",
} as const;

/** An account that works in clinic nº 1 and in the demo clinic, so login shows the clinic picker. */
export const MULTI_CLINIC_USER_EMAIL = "multiclinica@clinicachang.local";
const MULTI_CLINIC_USER = {
  email: MULTI_CLINIC_USER_EMAIL,
  fullName: "Dr. Rafael Multiclínica",
  devPassword: "DevOnly!MultiClinic2026",
  councilNumber: "34567",
} as const;

async function upsertDevAccount(
  owner: AppDatabase,
  account: { readonly email: string; readonly fullName: string; readonly devPassword: string },
): Promise<void> {
  const passwordHash = await hashPassword(account.devPassword);
  await owner
    .insert(users)
    .values({ email: account.email, passwordHash, fullName: account.fullName })
    .onConflictDoUpdate({ target: users.email, set: { passwordHash, mustChangePassword: false, updatedAt: new Date() } });
}

async function ensureDemoClinic(owner: AppDatabase): Promise<void> {
  const [existing] = await owner.select({ id: clinics.id }).from(clinics).where(eq(clinics.id, DEMO_CLINIC_ID));
  if (existing !== undefined) {
    return;
  }
  await provisionClinic(owner, {
    id: DEMO_CLINIC_ID,
    slug: "clinica-demo-ilheus",
    displayName: "Clínica Demo Ilhéus",
    legalName: "Clínica Demo Ilhéus Ltda",
    cnpj: "11.444.777/0001-61",
    cnes: "7654321",
    verificationPrefix: "DM",
    admin: { email: DEMO_CLINIC_ADMIN.email },
    source: "seed",
  });
}

/** A doctor profile of the account in `clinicId` (one per clinic, D2), with hours to book. */
async function ensureDoctorProfile(owner: AppDatabase, clinicId: ClinicId, userId: string): Promise<void> {
  await createTenantScope(clinicId, owner).run(async (tx) => {
    // The owner bypasses RLS, so every read names the clinic.
    await tx
      .insert(professionals)
      .values({
        userId,
        councilType: "CRM",
        councilNumber: MULTI_CLINIC_USER.councilNumber,
        councilUf: "BA",
        cboCode: "225125",
        signatureTitlePt: `${MULTI_CLINIC_USER.fullName} — CRM-BA ${MULTI_CLINIC_USER.councilNumber}`,
      })
      .onConflictDoNothing({ target: [professionals.clinicId, professionals.userId] });
    const [profile] = await tx
      .select({ id: professionals.id })
      .from(professionals)
      .where(and(eq(professionals.clinicId, clinicId), eq(professionals.userId, userId)));
    const [generalMedicine] = await tx
      .select({ id: specialties.id })
      .from(specialties)
      .where(and(eq(specialties.clinicId, clinicId), eq(specialties.code, "GENERAL_MEDICINE")));
    if (profile === undefined || generalMedicine === undefined) {
      throw new Error("Seeded doctor profile or GENERAL_MEDICINE specialty not found");
    }
    await tx
      .insert(professionalSpecialties)
      .values({ professionalId: profile.id, specialtyId: generalMedicine.id, isPrimary: true })
      .onConflictDoNothing({ target: [professionalSpecialties.professionalId, professionalSpecialties.specialtyId] });
    await seedDemoWorkingHours(tx, [profile.id]);
  });
}

/**
 * Dev seed of the clinics (spec 02, ticket 11): clinic nº 1 (Clínica Chang, created by the
 * migrations) with the template catalog, a second demo clinic provisioned like `clinic:create`
 * does, and one account that is a doctor in both. Idempotent: every run leaves the same state.
 */
export async function seedDemoClinics(owner: AppDatabase): Promise<void> {
  await createTenantScope(LEGACY_CLINIC_ID, owner).run(seedClinicTemplate);
  await upsertDevAccount(owner, DEMO_CLINIC_ADMIN);
  await ensureDemoClinic(owner);

  await upsertDevAccount(owner, MULTI_CLINIC_USER);
  for (const clinicId of [LEGACY_CLINIC_ID, DEMO_CLINIC_ID]) {
    const member = await addClinicMember(owner, {
      clinic: clinicId,
      email: MULTI_CLINIC_USER.email,
      roles: ["DOCTOR"],
      source: "seed",
    });
    await ensureDoctorProfile(owner, clinicId, member.userId);
  }
}
