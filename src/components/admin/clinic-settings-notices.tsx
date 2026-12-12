/** Issued PDFs are stored once, so clinic settings never rewrite them. */
export const CLINIC_SETTINGS_SCOPE_NOTICE_PT =
  "As alterações valem apenas para documentos emitidos a partir de agora.";

export function ClinicSettingsScopeNotice() {
  return <p className="mt-2 text-xs text-neutral-600">{CLINIC_SETTINGS_SCOPE_NOTICE_PT}</p>;
}
