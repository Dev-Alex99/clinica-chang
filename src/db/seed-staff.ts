import { and, eq } from "drizzle-orm";
import { hashPassword } from "../lib/auth/password";
import { CURRENT_PLATFORM_TERMS_VERSION } from "../lib/privacy/platform-terms-content";
import { LEGACY_CLINIC_ID } from "./clinic-id";
import {
  professionalSpecialties,
  professionals,
  rooms,
  specialties,
  userRoles,
  userTermsAcceptances,
  users,
} from "./schema";
import type { CouncilType, UserRole } from "./schema";
import type { TenantTx } from "./tenant-scope";

interface DevStaffSeed {
  readonly email: string;
  readonly fullName: string;
  readonly phone: string;
  readonly devPassword: string;
  readonly roles: readonly UserRole[];
  readonly professional?: {
    readonly councilType: CouncilType;
    readonly councilNumber: string;
    readonly councilUf: string;
    readonly rqeNumber?: string;
    readonly cboCode: string;
    readonly defaultRoomCode: string;
    readonly signatureTitlePt: string;
    readonly specialties: readonly { readonly code: string; readonly isPrimary: boolean }[];
  };
}

// DEV-ONLY credentials — NEVER used in production (guarded by NODE_ENV !== "production").
const DEV_STAFF_SEEDS: readonly DevStaffSeed[] = [
  {
    email: "admin.medico@clinicachang.local",
    fullName: "Dr. Carlos Chang",
    phone: "71999990001",
    devPassword: "DevOnly!AdminDoctor2026",
    roles: ["ADMIN", "DOCTOR"],
    professional: {
      councilType: "CRM",
      councilNumber: "12345",
      councilUf: "BA",
      rqeNumber: "9876",
      cboCode: "225125",
      defaultRoomCode: "CONS-01",
      signatureTitlePt: "Dr. Carlos Chang — CRM-BA 12345 | RQE 9876",
      specialties: [
        { code: "GENERAL_MEDICINE", isPrimary: true },
        { code: "ALLERGY_IMMUNOLOGY", isPrimary: false },
      ],
    },
  },
  {
    email: "medico.usg@clinicachang.local",
    fullName: "Dra. Mariana Oliveira",
    phone: "71999990002",
    devPassword: "DevOnly!Doctor2026",
    roles: ["DOCTOR"],
    professional: {
      councilType: "CRM",
      councilNumber: "23456",
      councilUf: "BA",
      cboCode: "225320",
      defaultRoomCode: "USG-01",
      signatureTitlePt: "Dra. Mariana Oliveira — CRM-BA 23456",
      specialties: [
        { code: "ULTRASOUND", isPrimary: true },
        { code: "GENERAL_MEDICINE", isPrimary: false },
        // Spec 04: the Alergologia, Pediatria and Gineco forms, tried by the E2E with this doctor.
        { code: "ALLERGY_IMMUNOLOGY", isPrimary: false },
        { code: "PEDIATRICS", isPrimary: false },
        { code: "GYNECOLOGY_OBSTETRICS", isPrimary: false },
      ],
    },
  },
  {
    email: "psicologa@clinicachang.local",
    fullName: "Dra. Beatriz Santos",
    phone: "71999990003",
    devPassword: "DevOnly!Psychologist2026",
    roles: ["PSYCHOLOGIST"],
    professional: {
      councilType: "CRP",
      councilNumber: "03/15432",
      councilUf: "BA",
      cboCode: "251510",
      defaultRoomCode: "PSI-01",
      signatureTitlePt: "Dra. Beatriz Santos — CRP 03/15432",
      specialties: [{ code: "PSYCHOLOGY", isPrimary: true }],
    },
  },
  {
    email: "secretaria@clinicachang.local",
    fullName: "Juliana Ferreira",
    phone: "71999990004",
    devPassword: "DevOnly!Secretary2026",
    roles: ["SECRETARY"],
  },
];

/** Clinic nº 1's catalog ids and dev staff accounts, by the codes and e-mails the demo data uses. */
export interface DevDemoContext {
  readonly specialtyByCode: ReadonlyMap<string, string>;
  readonly roomByCode: ReadonlyMap<string, string>;
  readonly userIdByEmail: ReadonlyMap<string, string>;
  readonly profIdByEmail: ReadonlyMap<string, string>;
}

/** Dev-only staff of clinic nº 1: accounts, roles, professionals and their specialties. */
export async function seedDevStaff(db: TenantTx): Promise<DevDemoContext> {
  const allSpecialties = await db
    .select()
    .from(specialties)
    .where(eq(specialties.clinicId, LEGACY_CLINIC_ID));
  const specialtyByCode = new Map(allSpecialties.map((row) => [row.code, row.id]));

  const allRooms = await db.select().from(rooms).where(eq(rooms.clinicId, LEGACY_CLINIC_ID));
  const roomByCode = new Map(allRooms.map((row) => [row.code, row.id]));

  const userIdByEmail = new Map<string, string>();
  const profIdByEmail = new Map<string, string>();

  for (const staff of DEV_STAFF_SEEDS) {
    const passwordHash = await hashPassword(staff.devPassword);

    await db
      .insert(users)
      .values({
        email: staff.email,
        passwordHash,
        fullName: staff.fullName,
        phone: staff.phone,
      })
      .onConflictDoUpdate({
        target: users.email,
        set: {
          passwordHash,
          updatedAt: new Date(),
        },
      });

    const [userRow] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, staff.email))
      .limit(1);

    if (userRow === undefined) {
      throw new Error(`Expected seeded user not found: ${staff.email}`);
    }
    userIdByEmail.set(staff.email, userRow.id);

    await db
      .insert(userTermsAcceptances)
      .values({ userId: userRow.id, termsVersion: CURRENT_PLATFORM_TERMS_VERSION })
      .onConflictDoNothing({
        target: [userTermsAcceptances.userId, userTermsAcceptances.termsVersion],
      });

    for (const role of staff.roles) {
      await db
        .insert(userRoles)
        .values({ clinicId: LEGACY_CLINIC_ID, userId: userRow.id, role })
        .onConflictDoNothing({ target: [userRoles.clinicId, userRoles.userId, userRoles.role] });
    }

    if (staff.professional !== undefined) {
      const defaultRoomId = roomByCode.get(staff.professional.defaultRoomCode) ?? null;

      await db
        .insert(professionals)
        .values({
          clinicId: LEGACY_CLINIC_ID,
          userId: userRow.id,
          councilType: staff.professional.councilType,
          councilNumber: staff.professional.councilNumber,
          councilUf: staff.professional.councilUf,
          rqeNumber: staff.professional.rqeNumber ?? null,
          cboCode: staff.professional.cboCode,
          defaultRoomId,
          signatureTitlePt: staff.professional.signatureTitlePt,
        })
        .onConflictDoNothing({ target: [professionals.clinicId, professionals.userId] });

      const [profRow] = await db
        .select({ id: professionals.id })
        .from(professionals)
        .where(
          and(eq(professionals.clinicId, LEGACY_CLINIC_ID), eq(professionals.userId, userRow.id)),
        )
        .limit(1);

      if (profRow === undefined) {
        throw new Error(`Expected seeded professional not found for user: ${staff.email}`);
      }
      profIdByEmail.set(staff.email, profRow.id);

      for (const spec of staff.professional.specialties) {
        const specialtyId = specialtyByCode.get(spec.code);
        if (specialtyId === undefined) {
          throw new Error(`Unknown specialty code in seed: ${spec.code}`);
        }

        await db
          .insert(professionalSpecialties)
          .values({
            professionalId: profRow.id,
            specialtyId,
            isPrimary: spec.isPrimary,
          })
          .onConflictDoNothing({
            target: [professionalSpecialties.professionalId, professionalSpecialties.specialtyId],
          });
      }
    }
  }

  return { specialtyByCode, roomByCode, userIdByEmail, profIdByEmail };
}
