/** The name staff call a patient by: the social name when there is one, else the full name. */
export function patientDisplayName(fullName: string, socialName: string | null): string {
  return socialName !== null && socialName.trim().length > 0 ? socialName : fullName;
}
