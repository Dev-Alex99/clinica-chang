import type { Role } from "@/lib/auth/roles";

/** Roles that cannot use the app until a second factor is enrolled (docs/07). */
export const MFA_REQUIRED_ROLES: readonly Role[] = ["ADMIN", "PSYCHOLOGIST"];

export function isMfaRequiredForRoles(roles: readonly Role[]): boolean {
  return roles.some((role) => MFA_REQUIRED_ROLES.includes(role));
}
