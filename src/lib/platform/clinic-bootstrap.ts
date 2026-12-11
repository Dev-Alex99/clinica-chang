import { and, count, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import type { AppDatabase } from "@/db";
import type { ClinicId } from "@/db/clinic-id";
import {
  professionalSpecialties,
  professionals,
  rooms,
  specialties,
  userRoles,
  users,
} from "@/db/schema";
import { createTenantScope } from "@/db/tenant-scope";
import type { TenantTx } from "@/db/tenant-scope";
import { generateUuidV7 } from "@/db/uuid";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import { hashPassword } from "@/lib/auth/password";
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from "@/lib/auth/password-policy";
import { PLATFORM_ACTOR_ROLE } from "./clinic-provisioning";
import { seedClinicTemplate } from "./clinic-template";

/** Default domain of a bare user name in `BOOTSTRAP_ADMIN_EMAIL`, as on the login form. */
const DEFAULT_EMAIL_DOMAIN = "clinicachang.cloud";

/** Settings of the first administrator, read from the deploy's `BOOTSTRAP_ADMIN_*` variables. */
export const bootstrapAdminSchema = z.object({
  email: z
    .string()
    .trim()
    .toLowerCase()
    .min(1)
    .transform((value) => (value.includes("@") ? value : `${value}@${DEFAULT_EMAIL_DOMAIN}`))
    .pipe(z.string().email().max(255)),
  password: z.string().trim().min(MIN_PASSWORD_LENGTH).max(MAX_PASSWORD_LENGTH),
  fullName: z.string().trim().min(3).max(200),
  crm: z.string().trim().min(1).max(20),
  signatureTitle: z.string().trim().max(200).optional(),
});

export type BootstrapAdmin = z.input<typeof bootstrapAdminSchema>;

export interface ClinicBootstrapResult {
  readonly templateSeeded: boolean;
  readonly adminCreated: boolean;
}

/** Specialties of the first administrator's doctor profile; the first is the primary one. */
const ADMIN_SPECIALTY_CODES = ["GENERAL_MEDICINE", "ALLERGY_IMMUNOLOGY"] as const;

// The schema owner bypasses RLS, so every read below names the clinic of `tx` explicitly.

async function isEmpty(tx: TenantTx): Promise<boolean> {
  const [specialtyCount] = await tx
    .select({ total: count() })
    .from(specialties)
    .where(eq(specialties.clinicId, tx.__tenant));
  const [roomCount] = await tx
    .select({ total: count() })
    .from(rooms)
    .where(eq(rooms.clinicId, tx.__tenant));
  return (specialtyCount?.total ?? 0) === 0 && (roomCount?.total ?? 0) === 0;
}

async function hasAdmin(tx: TenantTx): Promise<boolean> {
  const [admin] = await tx
    .select({ id: userRoles.id })
    .from(userRoles)
    .where(and(eq(userRoles.clinicId, tx.__tenant), eq(userRoles.role, "ADMIN")))
    .limit(1);
  return admin !== undefined;
}

async function createFirstAdmin(
  tx: TenantTx,
  admin: z.output<typeof bootstrapAdminSchema>,
): Promise<void> {
  const userId = generateUuidV7();
  await tx.insert(users).values({
    id: userId,
    email: admin.email,
    passwordHash: await hashPassword(admin.password),
    fullName: admin.fullName,
  });
  // A brand-new account (the insert above fails on a taken e-mail): no other clinic knows it.
  await tx.insert(userRoles).values([
    { userId, role: "ADMIN" },
    { userId, role: "DOCTOR" },
  ]);

  const [defaultRoom] = await tx
    .select({ id: rooms.id })
    .from(rooms)
    .where(and(eq(rooms.clinicId, tx.__tenant), eq(rooms.code, "CONS-01")))
    .limit(1);
  const professionalId = generateUuidV7();
  await tx.insert(professionals).values({
    id: professionalId,
    userId,
    councilType: "CRM",
    councilNumber: admin.crm,
    councilUf: "BA",
    cboCode: "225125",
    defaultRoomId: defaultRoom?.id ?? null,
    signatureTitlePt: admin.signatureTitle ?? admin.fullName,
  });
  const adminSpecialties = await tx
    .select({ id: specialties.id, code: specialties.code })
    .from(specialties)
    .where(
      and(
        eq(specialties.clinicId, tx.__tenant),
        inArray(specialties.code, [...ADMIN_SPECIALTY_CODES]),
      ),
    );
  for (const specialty of adminSpecialties) {
    await tx.insert(professionalSpecialties).values({
      professionalId,
      specialtyId: specialty.id,
      isPrimary: specialty.code === ADMIN_SPECIALTY_CODES[0],
    });
  }
  await recordAuditEvent(tx, {
    actorRole: PLATFORM_ACTOR_ROLE,
    action: "PLATFORM_ADMIN_BOOTSTRAPPED",
    resourceType: "users",
    resourceId: userId,
    metadata: { source: "bootstrap", roles: ["ADMIN", "DOCTOR"] },
  });
}

/**
 * What the deploy bootstrap does to clinic nº 1 on every container start (spec 02, D15): seeds
 * the template specialties and rooms while the clinic has none, and creates the first
 * administrator (an ADMIN who is also the clinic's doctor) while it has no ADMIN. Create-only:
 * once data exists, the app is its source of truth and a restart never rewrites it.
 */
export async function bootstrapClinic(
  owner: AppDatabase,
  clinicId: ClinicId,
  admin: BootstrapAdmin | null,
): Promise<ClinicBootstrapResult> {
  const adminSettings = admin === null ? null : bootstrapAdminSchema.parse(admin);
  return createTenantScope(clinicId, owner).run(async (tx) => {
    const templateSeeded = await isEmpty(tx);
    if (templateSeeded) {
      await seedClinicTemplate(tx);
    }
    const adminCreated = adminSettings !== null && !(await hasAdmin(tx));
    if (adminCreated) {
      await createFirstAdmin(tx, adminSettings);
    }
    return { templateSeeded, adminCreated };
  });
}
