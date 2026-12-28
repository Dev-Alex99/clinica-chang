import { and, eq } from "drizzle-orm";
import { hashPassword } from "../lib/auth/password";
import { CURRENT_PLATFORM_TERMS_VERSION } from "../lib/privacy/platform-terms-content";
import { addClinicMember } from "../lib/platform/clinic-operations";
import { provisionClinic } from "../lib/platform/clinic-provisioning";
import { seedClinicTemplate } from "../lib/platform/clinic-template";
import { LEGACY_CLINIC_ID, parseClinicId } from "./clinic-id";
import type { ClinicId } from "./clinic-id";
import type { AppDatabase } from "./index";
import {
  clinics,
  professionalSpecialties,
  professionals,
  specialties,
  userTermsAcceptances,
  users,
} from "./schema";
import {
  CLINIC_CHANG_QUEUE_PATIENT,
  DEMO_CLINIC_QUEUE_PATIENT,
  seedWaitingPatient,
} from "./seed-demo-queues";
import { seedDemoWorkingHours } from "./seed-demo-support";
import { seedDemoTemplates } from "./seed-templates";
import { createTenantScope } from "./tenant-scope";

/** The second clinic of the dev seed, fixed so local tests and E2E can name it. */
export const DEMO_CLINIC_ID: ClinicId = parseClinicId("00000000-0000-7000-8000-000000000002");

// DEV-ONLY credentials — NEVER used in production (the seed only runs them outside production).
/** The demo clinic's ADMIN, also a doctor there: a user of that clinic only. */
export const DEMO_CLINIC_ADMIN_EMAIL = "admin@clinicademo.local";
const DEMO_CLINIC_ADMIN = {
  email: DEMO_CLINIC_ADMIN_EMAIL,
  fullName: "Dra. Helena Prado",
  devPassword: "DevOnly!DemoAdmin2026",
  councilNumber: "45678",
} as const;

/** An account that works in clinic nº 1 and in the demo clinic, so login shows the clinic picker. */
export const MULTI_CLINIC_USER_EMAIL = "multiclinica@clinicachang.local";
const MULTI_CLINIC_USER = {
  email: MULTI_CLINIC_USER_EMAIL,
  fullName: "Dr. Rafael Multiclínica",
  devPassword: "DevOnly!MultiClinic2026",
  councilNumber: "34567",
} as const;

/**
 * Creates the dev account or gives it back its dev password with no pending password change or
 * second-factor mandate. Run again after the account joins a clinic, which resets its credentials
 * as it does in production (see `joinClinic`).
 */
async function upsertDevAccount(
  owner: AppDatabase,
  account: { readonly email: string; readonly fullName: string; readonly devPassword: string },
): Promise<void> {
  const passwordHash = await hashPassword(account.devPassword);
  await owner
    .insert(users)
    .values({ email: account.email, passwordHash, fullName: account.fullName })
    .onConflictDoUpdate({
      target: users.email,
      set: { passwordHash, mustChangePassword: false, mfaRequired: false, updatedAt: new Date() },
    });
  const [userRow] = await owner
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, account.email))
    .limit(1);
  if (userRow !== undefined) {
    await owner
      .insert(userTermsAcceptances)
      .values({ userId: userRow.id, termsVersion: CURRENT_PLATFORM_TERMS_VERSION })
      .onConflictDoNothing({
        target: [userTermsAcceptances.userId, userTermsAcceptances.termsVersion],
      });
  }
}

async function ensureDemoClinic(owner: AppDatabase): Promise<void> {
  const [existing] = await owner
    .select({ id: clinics.id })
    .from(clinics)
    .where(eq(clinics.id, DEMO_CLINIC_ID));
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

interface DemoDoctor {
  readonly fullName: string;
  readonly councilNumber: string;
}

/**
 * A doctor profile of the account in `clinicId` (one per clinic, D2), with hours to book.
 * Returns the profile's id.
 */
async function ensureDoctorProfile(
  owner: AppDatabase,
  clinicId: ClinicId,
  userId: string,
  doctor: DemoDoctor,
): Promise<string> {
  return createTenantScope(clinicId, owner).run(async (tx) => {
    // The owner bypasses RLS, so every read names the clinic.
    await tx
      .insert(professionals)
      .values({
        userId,
        councilType: "CRM",
        councilNumber: doctor.councilNumber,
        councilUf: "BA",
        cboCode: "225125",
        signatureTitlePt: `${doctor.fullName} — CRM-BA ${doctor.councilNumber}`,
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
      .onConflictDoNothing({
        target: [professionalSpecialties.professionalId, professionalSpecialties.specialtyId],
      });
    await seedDemoWorkingHours(tx, [profile.id]);
    return profile.id;
  });
}

/**
 * Dev seed of the clinics (spec 02, tickets 11 and 12): clinic nº 1 (Clínica Chang, created by
 * the migrations) with the template catalog, a second demo clinic provisioned like
 * `clinic:create` does, whose ADMIN is also a doctor there, and one account that is a doctor in
 * both with one waiting patient in each. Idempotent: every run leaves the same state.
 */
export async function seedDemoClinics(owner: AppDatabase): Promise<void> {
  await createTenantScope(LEGACY_CLINIC_ID, owner).run(seedClinicTemplate);
  await upsertDevAccount(owner, DEMO_CLINIC_ADMIN);
  await ensureDemoClinic(owner);
  const demoAdmin = await addClinicMember(owner, {
    clinic: DEMO_CLINIC_ID,
    email: DEMO_CLINIC_ADMIN.email,
    roles: ["DOCTOR"],
    source: "seed",
  });
  await ensureDoctorProfile(owner, DEMO_CLINIC_ID, demoAdmin.userId, DEMO_CLINIC_ADMIN);

  await upsertDevAccount(owner, MULTI_CLINIC_USER);
  const queues = [
    { clinicId: LEGACY_CLINIC_ID, patient: CLINIC_CHANG_QUEUE_PATIENT },
    { clinicId: DEMO_CLINIC_ID, patient: DEMO_CLINIC_QUEUE_PATIENT },
  ];
  for (const [ordinal, { clinicId, patient }] of queues.entries()) {
    const member = await addClinicMember(owner, {
      clinic: clinicId,
      email: MULTI_CLINIC_USER.email,
      roles: ["DOCTOR"],
      source: "seed",
    });
    const professionalId = await ensureDoctorProfile(
      owner,
      clinicId,
      member.userId,
      MULTI_CLINIC_USER,
    );
    await createTenantScope(clinicId, owner).run(async (tx) => {
      await seedWaitingPatient(tx, clinicId, patient, { professionalId, userId: member.userId });
      await seedDemoTemplates(tx, ordinal + 1, professionalId);
    });
  }
  await upsertDevAccount(owner, DEMO_CLINIC_ADMIN);
  await upsertDevAccount(owner, MULTI_CLINIC_USER);
}
