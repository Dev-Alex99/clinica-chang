import { and, eq, inArray } from "drizzle-orm";
import { professionals, professionalSpecialties, rooms, specialties } from "@/db/schema";
import type { CouncilType } from "@/db/schema/enums";
import type { TenantTx } from "@/db/tenant-scope";
import { generateUuidV7 } from "@/db/uuid";
import type { Role } from "@/lib/auth/roles";
import {
  AdminUserValidationError,
  DEFAULT_CBO_DOCTOR,
  DEFAULT_CBO_PSYCHOLOGIST,
} from "./admin-user-schemas";

/** The professional profile a user holds in the clinic of `tx`, if any. */
export async function findClinicProfessional(tx: TenantTx, userId: string) {
  const [row] = await tx
    .select({
      id: professionals.id,
      councilType: professionals.councilType,
      councilNumber: professionals.councilNumber,
      councilUf: professionals.councilUf,
      rqeNumber: professionals.rqeNumber,
      signatureTitlePt: professionals.signatureTitlePt,
      defaultRoomId: professionals.defaultRoomId,
      isActive: professionals.isActive,
    })
    .from(professionals)
    // user ids span clinics: the explicit clinic keeps a schema-owner connection right too.
    .where(and(eq(professionals.userId, userId), eq(professionals.clinicId, tx.__tenant)))
    .limit(1);
  return row;
}

export type ClinicProfessional = NonNullable<Awaited<ReturnType<typeof findClinicProfessional>>>;

/**
 * A professional profile may point only at rooms and specialties of its own clinic. Foreign keys
 * do not see RLS, so a room id of another clinic would otherwise be accepted; under the clinic's
 * scope such an id is simply not found.
 */
export async function assertReferencesInClinic(
  tx: TenantTx,
  references: {
    readonly defaultRoomId?: string | null | undefined;
    readonly specialtyIds?: readonly string[] | undefined;
  },
): Promise<void> {
  const invalid = new AdminUserValidationError(
    "INVALID_REFERENCE",
    "Referenced room or specialty does not exist in the clinic",
    "Sala padrão ou especialidade informada não existe.",
  );
  if (references.defaultRoomId !== undefined && references.defaultRoomId !== null) {
    const [room] = await tx
      .select({ id: rooms.id })
      .from(rooms)
      .where(eq(rooms.id, references.defaultRoomId));
    if (room === undefined) {
      throw invalid;
    }
  }
  const specialtyIds = Array.from(new Set(references.specialtyIds ?? []));
  if (specialtyIds.length > 0) {
    const found = await tx
      .select({ id: specialties.id })
      .from(specialties)
      .where(inArray(specialties.id, specialtyIds));
    if (found.length !== specialtyIds.length) {
      throw invalid;
    }
  }
}

export function defaultCouncilType(roles: readonly Role[]): CouncilType {
  return roles.includes("PSYCHOLOGIST") && !roles.includes("DOCTOR") ? "CRP" : "CRM";
}

export function defaultCboCode(councilType: CouncilType): string {
  return councilType === "CRP" ? DEFAULT_CBO_PSYCHOLOGIST : DEFAULT_CBO_DOCTOR;
}

export function normalizeRqe(rqe: string | null | undefined): string | null {
  return rqe !== undefined && rqe !== null && rqe.trim().length > 0 ? rqe.trim() : null;
}

export function formatDefaultSignatureTitle(
  fullName: string,
  councilType: CouncilType,
  councilUf: string,
  councilNumber: string,
  rqeNumber: string | null,
): string {
  return `${fullName} — ${councilType}-${councilUf} ${councilNumber}${rqeNumber !== null ? ` | RQE ${rqeNumber}` : ""}`;
}

/** Replaces the specialties of a profile; the first one is the primary specialty. */
export async function replaceProfessionalSpecialties(
  tx: TenantTx,
  professionalId: string,
  specialtyIds: readonly string[],
): Promise<void> {
  await tx
    .delete(professionalSpecialties)
    .where(eq(professionalSpecialties.professionalId, professionalId));
  const unique = Array.from(new Set(specialtyIds));
  if (unique.length > 0) {
    await tx.insert(professionalSpecialties).values(
      unique.map((specialtyId, index) => ({
        professionalId,
        specialtyId,
        isPrimary: index === 0,
      })),
    );
  }
}

export interface NewProfessionalProfile {
  readonly userId: string;
  readonly councilType: CouncilType;
  readonly councilNumber: string;
  readonly councilUf: string;
  readonly rqeNumber: string | null;
  readonly cboCode: string;
  readonly defaultRoomId: string | null;
  readonly signatureTitlePt: string;
  readonly isActive: boolean;
  readonly specialtyIds: readonly string[];
}

/** Creates the user's profile in the clinic of `tx`, or rewrites the one left there earlier. */
export async function saveProfessionalProfile(
  tx: TenantTx,
  profile: NewProfessionalProfile,
): Promise<string> {
  const { specialtyIds, ...values } = profile;
  const existing = await findClinicProfessional(tx, profile.userId);
  let professionalId: string;
  if (existing === undefined) {
    professionalId = generateUuidV7();
    await tx.insert(professionals).values({ id: professionalId, ...values });
  } else {
    professionalId = existing.id;
    await tx
      .update(professionals)
      .set({ ...values, updatedAt: new Date() })
      .where(eq(professionals.id, professionalId));
  }
  await replaceProfessionalSpecialties(tx, professionalId, specialtyIds);
  return professionalId;
}
