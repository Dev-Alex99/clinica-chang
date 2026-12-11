import { and, asc, eq } from "drizzle-orm";
import { professionals, professionalSpecialties, rooms, specialties, users } from "@/db/schema";
import type { CouncilType, RecordDomain, RoomType } from "@/db/schema";
import type { TenantScope } from "@/db/tenant-scope";
import { assertAuthorized } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";

export interface CatalogSpecialtyItem {
  readonly id: string;
  readonly code: string;
  readonly namePt: string;
  readonly recordDomain: RecordDomain;
  readonly defaultDurationMin: number;
}

export interface CatalogRoomItem {
  readonly id: string;
  readonly code: string;
  readonly namePt: string;
  readonly roomType: RoomType;
}

export interface CatalogProfessionalItem {
  readonly id: string;
  readonly userId: string;
  readonly displayName: string;
  readonly councilType: CouncilType;
  readonly councilNumber: string;
  readonly councilUf: string;
  readonly defaultRoomId: string | null;
  readonly signatureTitlePt: string;
  readonly specialtyIds: readonly string[];
}

export interface ClinicCatalog {
  readonly specialties: readonly CatalogSpecialtyItem[];
  readonly rooms: readonly CatalogRoomItem[];
  readonly professionals: readonly CatalogProfessionalItem[];
}

/**
 * Returns the clinic's active specialties, rooms, and professionals (with linked specialty IDs)
 * for agenda and reception UI selectors.
 */
export async function getClinicCatalog(
  scope: TenantScope,
  actor: AuthActor,
): Promise<ClinicCatalog> {
  assertAuthorized(actor, "appointments", "read");

  return scope.run(async (tx) => {
    const activeSpecialties = await tx
      .select({
        id: specialties.id,
        code: specialties.code,
        namePt: specialties.namePt,
        recordDomain: specialties.recordDomain,
        defaultDurationMin: specialties.defaultDurationMin,
      })
      .from(specialties)
      .where(eq(specialties.isActive, true))
      .orderBy(asc(specialties.namePt));
    const activeRooms = await tx
      .select({
        id: rooms.id,
        code: rooms.code,
        namePt: rooms.namePt,
        roomType: rooms.roomType,
      })
      .from(rooms)
      .where(eq(rooms.isActive, true))
      .orderBy(asc(rooms.namePt));
    const activeProfessionals = await tx
      .select({
        id: professionals.id,
        userId: professionals.userId,
        displayName: users.fullName,
        councilType: professionals.councilType,
        councilNumber: professionals.councilNumber,
        councilUf: professionals.councilUf,
        defaultRoomId: professionals.defaultRoomId,
        signatureTitlePt: professionals.signatureTitlePt,
      })
      .from(professionals)
      .innerJoin(users, eq(professionals.userId, users.id))
      .where(and(eq(professionals.isActive, true), eq(users.isActive, true)))
      .orderBy(asc(users.fullName));
    const specialtyLinks = await tx
      .select({
        professionalId: professionalSpecialties.professionalId,
        specialtyId: professionalSpecialties.specialtyId,
      })
      .from(professionalSpecialties)
      .innerJoin(specialties, eq(professionalSpecialties.specialtyId, specialties.id))
      .where(eq(specialties.isActive, true));

    const specialtiesByProfessional = new Map<string, string[]>();
    for (const link of specialtyLinks) {
      const existing = specialtiesByProfessional.get(link.professionalId);
      if (existing !== undefined) {
        existing.push(link.specialtyId);
      } else {
        specialtiesByProfessional.set(link.professionalId, [link.specialtyId]);
      }
    }

    return {
      specialties: activeSpecialties,
      rooms: activeRooms,
      professionals: activeProfessionals.map((prof) => ({
        ...prof,
        specialtyIds: specialtiesByProfessional.get(prof.id) ?? [],
      })),
    };
  });
}
