import { z } from "zod";

/**
 * Canonical system roles aligned with docs/03-roles-y-permisos.md and docs/06-modelo-de-datos.md.
 */
export const ROLES = ["SECRETARY", "DOCTOR", "PSYCHOLOGIST", "ADMIN"] as const;

export type Role = (typeof ROLES)[number];

export const roleSchema = z.enum(ROLES);

/**
 * Professional regulatory councils recognized by Clínica Chang:
 * - CRM: Conselho Regional de Medicina (physicians)
 * - CRP: Conselho Regional de Psicologia (psychologists — CFP/CRP-03 isolation)
 */
export const COUNCIL_TYPES = ["CRM", "CRP"] as const;

export type CouncilType = (typeof COUNCIL_TYPES)[number];

export const councilTypeSchema = z.enum(COUNCIL_TYPES);

/**
 * Authenticated actor passed to service-layer RBAC guards.
 * Supports multi-role users (e.g., clinic owner holding both ADMIN and DOCTOR).
 */
export interface AuthActor {
  readonly userId: string;
  readonly roles: readonly Role[];
  readonly activeRole?: Role;
  readonly isActive?: boolean;
  readonly professionalId: string | null;
  readonly councilType: CouncilType | null;
  readonly councilNumber: string | null;
  readonly councilActive?: boolean;
}

export const authActorSchema = z.object({
  userId: z.string().min(1),
  roles: z.array(roleSchema).min(1),
  activeRole: roleSchema.optional(),
  isActive: z.boolean().optional(),
  professionalId: z.string().min(1).nullable(),
  councilType: councilTypeSchema.nullable(),
  councilNumber: z.string().min(1).nullable(),
  councilActive: z.boolean().optional(),
});

/**
 * Checks whether an authenticated actor holds the given role.
 */
export function hasRole(actor: AuthActor, role: Role): boolean {
  if (actor.isActive === false) {
    return false;
  }
  return actor.roles.includes(role);
}

/**
 * Checks whether an authenticated actor holds at least one of the given roles.
 */
export function hasAnyRole(actor: AuthActor, roles: readonly Role[]): boolean {
  if (actor.isActive === false) {
    return false;
  }
  return roles.some((role) => actor.roles.includes(role));
}

/**
 * Verifies that the actor has a valid, active professional registration for the
 * expected regulatory council (CRM or CRP) and a non-empty professional ID.
 */
export function hasActiveCouncil(actor: AuthActor, expected: CouncilType): boolean {
  if (actor.isActive === false || actor.councilActive === false) {
    return false;
  }

  return (
    actor.councilType === expected &&
    actor.professionalId !== null &&
    actor.professionalId.trim().length > 0 &&
    actor.councilNumber !== null &&
    actor.councilNumber.trim().length > 0
  );
}
