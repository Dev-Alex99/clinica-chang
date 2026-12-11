export interface QueueSummaryPillsProps {
  readonly waiting: number;
  readonly called: number;
  readonly inProgress: number;
  readonly finished: number;
}

/** The four counters of today's queue in the header strip. */
export function QueueSummaryPills({
  waiting,
  called,
  inProgress,
  finished,
}: QueueSummaryPillsProps) {
  return (
    <section aria-label="Resumo da fila de hoje" className="flex flex-wrap items-center gap-1.5">
      <span className="inline-flex items-center gap-1.5 rounded-full border border-[#C3E7EC] bg-[#F4FAFB] px-2.5 py-1 text-xs font-medium text-[#263547]">
        <span className="text-slate-500">Aguardando</span>
        <strong className="font-bold tabular-nums text-[#263547]">{waiting}</strong>
      </span>
      <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50/70 px-2.5 py-1 text-xs font-medium text-amber-900">
        <span>Chamado</span>
        <strong className="font-bold tabular-nums">{called}</strong>
      </span>
      <span className="inline-flex items-center gap-1.5 rounded-full border border-[#9ED8DF] bg-[#E6F6F8] px-2.5 py-1 text-xs font-medium text-[#1E7A84]">
        <span>Em Atendimento</span>
        <strong className="font-bold tabular-nums text-[#263547]">{inProgress}</strong>
      </span>
      <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50/70 px-2.5 py-1 text-xs font-medium text-emerald-800">
        <span>Finalizados</span>
        <strong className="font-bold tabular-nums">{finished}</strong>
      </span>
    </section>
  );
}

export interface NewArrivalBannerProps {
  readonly patientDisplayName: string;
  readonly queueNumber: string;
  readonly roomName: string;
  readonly onDismiss: () => void;
}

/** Polite announcement of a patient who just joined the queue. */
export function NewArrivalBanner({
  patientDisplayName,
  queueNumber,
  roomName,
  onDismiss,
}: NewArrivalBannerProps) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#C3E7EC] bg-[#E6F6F8] px-4 py-2.5 text-xs text-[#263547] shadow-2xs">
      <div className="flex items-center gap-2">
        <span className="flex h-2 w-2 rounded-full bg-[#1E7A84]" aria-hidden="true" />
        <p>
          <span className="font-semibold">Novo paciente na fila:</span>{" "}
          <span className="font-medium">{patientDisplayName}</span>{" "}
          <span className="text-[#1E7A84]">
            (Senha {queueNumber} • {roomName})
          </span>
        </p>
      </div>
      <button
        type="button"
        onClick={onDismiss}
        aria-label={`Dispensar aviso de chegada de ${patientDisplayName}`}
        className="rounded-md px-2 py-0.5 text-xs font-semibold text-[#263547] transition hover:bg-[#C3E7EC]/60"
      >
        Dispensar
      </button>
    </div>
  );
}

/** The circular-arrows icon of "Atualizar", spinning while a refresh runs. */
export function RefreshIcon({ isSpinning }: { readonly isSpinning: boolean }) {
  return (
    <svg
      className={`h-3.5 w-3.5 text-slate-500 ${isSpinning ? "animate-spin" : ""}`}
      viewBox="0 0 20 20"
      fill="currentColor"
      aria-hidden="true"
    >
      <path
        fillRule="evenodd"
        d="M15.312 11.424a5.5 5.5 0 0 1-9.201 2.466l-.312-.311h2.433a.75.75 0 0 0 0-1.5H3.989a.75.75 0 0 0-.75.75v4.242a.75.75 0 0 0 1.5 0v-2.43l.31.31a7 7 0 0 0 11.712-3.138.75.75 0 0 0-1.449-.39Zm1.23-3.723a.75.75 0 0 0 .219-.53V2.929a.75.75 0 0 0-1.5 0V5.36l-.31-.31A7 7 0 0 0 3.239 8.188a.75.75 0 1 0 1.448.389A5.5 5.5 0 0 1 13.89 6.11l.311.31h-2.432a.75.75 0 0 0 0 1.5h4.243a.75.75 0 0 0 .53-.219Z"
        clipRule="evenodd"
      />
    </svg>
  );
}
