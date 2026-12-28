import type { Role } from "@/lib/auth/roles";

/** Roles that cannot use the app until a second factor is enrolled (docs/07). */
export const MFA_REQUIRED_ROLES: readonly Role[] = ["ADMIN", "PSYCHOLOGIST", "DOCTOR"];

export function isMfaRequiredForRoles(roles: readonly Role[]): boolean {
  return roles.some((role) => MFA_REQUIRED_ROLES.includes(role));
}

/**
 * Whether a second factor is mandatory: for the roles held in the active clinic, or for every
 * account that spans several clinics (`users.mfa_required`, spec 02 ticket 14), whatever its roles.
 */
export function isMfaRequired(
  account: { readonly mfaRequired: boolean },
  roles: readonly Role[],
): boolean {
  return account.mfaRequired || isMfaRequiredForRoles(roles);
}
