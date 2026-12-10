/** Issued PDFs are stored once, so clinic settings never rewrite them. */
export const CLINIC_SETTINGS_SCOPE_NOTICE_PT =
  "As alterações valem apenas para documentos emitidos a partir de agora.";

export function ClinicSettingsScopeNotice() {
  return <p className="mt-2 text-xs text-slate-600">{CLINIC_SETTINGS_SCOPE_NOTICE_PT}</p>;
}

interface ClinicSettingsSummaryProps {
  readonly clinicName: string;
  readonly city: string;
  readonly cnpj: string | null;
}

export function ClinicSettingsSummary({ clinicName, city, cnpj }: ClinicSettingsSummaryProps) {
  return (
    <p className="mt-2 truncate text-xs text-slate-600">
      <span className="font-semibold text-[#263547]">{clinicName}</span>
      {" • "}
      {city}
      {cnpj !== null && cnpj.length > 0 ? ` • CNPJ ${cnpj}` : ""}
    </p>
  );
}
