import type { EncounterStatus } from "@/db/schema/enums";

const ENCOUNTER_STATUS_LABELS: Readonly<Record<EncounterStatus, string>> = {
  WAITING: "Aguardando",
  CALLED: "Chamado",
  IN_PROGRESS: "Em Atendimento",
  FINISHED: "Finalizado",
  CANCELLED: "Cancelado",
  NO_SHOW: "Não Compareceu",
};

const ENCOUNTER_STATUS_CLASSES: Readonly<Record<EncounterStatus, string>> = {
  WAITING: "bg-warning-50 text-warning-800 border-warning-200",
  CALLED: "bg-info-50 text-info-800 border-info-200",
  IN_PROGRESS: "bg-primary-50 text-primary-700 border-primary-300",
  FINISHED: "bg-success-50 text-success-800 border-success-200",
  CANCELLED: "bg-neutral-100 text-neutral-600 border-neutral-300",
  NO_SHOW: "bg-danger-50 text-danger-800 border-danger-200",
};

export function EncounterStatusBadge({ status }: { readonly status: EncounterStatus }) {
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold ${ENCOUNTER_STATUS_CLASSES[status]}`}
    >
      {ENCOUNTER_STATUS_LABELS[status]}
    </span>
  );
}
