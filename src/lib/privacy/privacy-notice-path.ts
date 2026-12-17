/** Path of a clinic's public privacy notice page. No server dependencies. */
export function privacyNoticePath(clinicSlug: string): string {
  return `/privacidade/${clinicSlug}`;
}
