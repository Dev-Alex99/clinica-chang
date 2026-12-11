import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import type { AppDatabase } from "@/db";
import { parseClinicId } from "@/db/clinic-id";
import type { ClinicId } from "@/db/clinic-id";
import { professionals, userRoles } from "@/db/schema";
import { createTenantScope } from "@/db/tenant-scope";
import type { DbOrTx } from "@/lib/audit/audit-service";
import { councilTypeSchema } from "@/lib/auth/roles";
import type { AuthActor } from "@/lib/auth/roles";

/** A clinic the user may work in, as `list_user_clinics` reports it: id and display name only. */
export interface ClinicMembership {
  readonly clinicId: ClinicId;
  readonly displayName: string;
}

const membershipRowSchema = z.object({ clinic_id: z.string(), display_name: z.string() });

/**
 * Active clinics where the user holds at least one role (spec 02, D3). Runs before any clinic is
 * chosen, so it goes through the `SECURITY DEFINER` function instead of the RLS-protected tables.
 */
export async function listUserClinics(
  db: DbOrTx,
  userId: string,
): Promise<readonly ClinicMembership[]> {
  const result = await db.execute(
    sql`SELECT clinic_id, display_name FROM list_user_clinics(${userId}::uuid)`,
  );
  return result.rows.map((row) => {
    const parsed = membershipRowSchema.parse(row);
    return { clinicId: parseClinicId(parsed.clinic_id), displayName: parsed.display_name };
  });
}

/** Clinic-scoped part of an actor: roles and professional profile inside one clinic. */
export type ClinicActorProfile = Omit<AuthActor, "isActive">;

/**
 * Resolves the user's roles and professional profile inside `clinicId`, through that clinic's
 * TenantScope. The explicit `clinic_id` filter keeps the answer right on a connection that
 * bypasses RLS (schema owner). Returns `null` when the user holds no role there.
 */
export async function resolveClinicActorProfile(
  db: AppDatabase,
  userId: string,
  clinicId: ClinicId,
): Promise<ClinicActorProfile | null> {
  return createTenantScope(clinicId, db).run(async (tx) => {
    const roleRows = await tx
      .select({ role: userRoles.role })
      .from(userRoles)
      .where(and(eq(userRoles.userId, userId), eq(userRoles.clinicId, clinicId)))
      .orderBy(userRoles.createdAt);
    if (roleRows.length === 0) {
      return null;
    }
    const [professional] = await tx
      .select({
        id: professionals.id,
        councilType: professionals.councilType,
        councilNumber: professionals.councilNumber,
        isActive: professionals.isActive,
      })
      .from(professionals)
      .where(and(eq(professionals.userId, userId), eq(professionals.clinicId, clinicId)))
      .limit(1);

    const roles = roleRows.map((row) => row.role);
    if (professional === undefined) {
      return { userId, roles, professionalId: null, councilType: null, councilNumber: null };
    }
    const councilType = councilTypeSchema.safeParse(professional.councilType);
    return {
      userId,
      roles,
      professionalId: professional.id,
      councilType: councilType.success ? councilType.data : null,
      councilNumber: professional.councilNumber,
      councilActive: professional.isActive,
    };
  });
}
