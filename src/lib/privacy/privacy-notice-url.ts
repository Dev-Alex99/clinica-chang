import { privacyNoticePath } from "./privacy-notice-path";

/**
 * The sentence the document PDFs print about the issuing clinic's privacy notice. A PDF needs an
 * absolute address, so it uses the platform's canonical host (`CANONICAL_HOST`); without one
 * (development, tests) it points to the reception instead.
 */
export function privacyNoticeFooterLine(clinicSlug: string, canonicalHost: string | null): string {
  return canonicalHost === null
    ? "Aviso de privacidade disponível na recepção da clínica."
    : `Aviso de privacidade: https://${canonicalHost}${privacyNoticePath(clinicSlug)}.`;
}
