/**
 * The clinic data a PDF header prints. It always comes from the issuing clinic's row in `clinics`
 * (`getClinicBranding`), never from the environment (spec 02, D8).
 */
export interface ClinicProfile {
  name: string;
  address: string;
  phone?: string | undefined;
  email?: string | undefined;
  cnpj: string;
  cnes?: string | undefined;
  city: string;
  /** Where the clinic's privacy notice is, printed in the footer of its documents. */
  privacyNoticeLine?: string | undefined;
}
