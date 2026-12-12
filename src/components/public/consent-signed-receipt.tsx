import { CheckCircleIcon, ShieldCheckIcon } from "@/components/ui/icons";

export interface ConsentSignedReceiptProps {
  readonly clinicName: string;
  readonly title: string;
  readonly patientDisplayName: string;
  readonly signerName: string;
  readonly signedAt: string;
  readonly contentHash: string;
}

function formatFullTimestampPtBr(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return isoString;
  }
  return new Intl.DateTimeFormat("pt-BR", {
    day: "2-digit",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).format(date);
}

/** What the signer sees once the TCLE is signed: the record of what was signed, by whom, when. */
export function ConsentSignedReceipt({
  clinicName,
  title,
  patientDisplayName,
  signerName,
  signedAt,
  contentHash,
}: ConsentSignedReceiptProps) {
  const rows: ReadonlyArray<readonly [string, string]> = [
    ["Documento", title],
    ["Paciente", patientDisplayName],
    ["Assinado por", signerName],
    ["Data e horário", formatFullTimestampPtBr(signedAt)],
  ];

  return (
    <section
      aria-live="polite"
      className="flex flex-col items-start gap-4 rounded-lg border border-neutral-200 bg-white p-6 sm:p-8"
    >
      <span className="inline-flex h-11 w-11 items-center justify-center rounded-full bg-success-bg text-success-text">
        <CheckCircleIcon size="lg" />
      </span>
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold text-neutral-900">Termo assinado</h1>
        <p className="text-base text-neutral-700">
          O documento já foi anexado ao seu prontuário na {clinicName}.
        </p>
      </div>

      <dl className="w-full divide-y divide-neutral-200 border-y border-neutral-200 text-sm">
        {rows.map(([label, value]) => (
          <div
            key={label}
            className="flex flex-col gap-0.5 py-3 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4"
          >
            <dt className="text-neutral-600">{label}</dt>
            <dd className="font-semibold text-neutral-900 tabular-nums sm:text-right">{value}</dd>
          </div>
        ))}
        <div className="flex flex-col gap-0.5 py-3 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
          <dt className="text-neutral-600">Código de integridade</dt>
          <dd className="font-mono text-sm font-semibold tracking-wider text-primary-700 sm:text-right">
            {contentHash.slice(0, 16).toUpperCase()}
          </dd>
        </div>
      </dl>

      <p className="flex items-center gap-2 text-sm text-neutral-600">
        <span className="text-primary-700">
          <ShieldCheckIcon />
        </span>
        Você já pode fechar esta janela ou devolver o dispositivo à equipe da clínica.
      </p>
    </section>
  );
}
