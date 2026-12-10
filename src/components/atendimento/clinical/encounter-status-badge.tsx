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
  WAITING: "bg-amber-50 text-amber-800 border-amber-200",
  CALLED: "bg-sky-50 text-sky-800 border-sky-200",
  IN_PROGRESS: "bg-[#E6F6F8] text-[#1E7A84] border-[#9ED8DF]",
  FINISHED: "bg-emerald-50 text-emerald-800 border-emerald-200",
  CANCELLED: "bg-slate-100 text-slate-600 border-slate-300",
  NO_SHOW: "bg-red-50 text-red-800 border-red-200",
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
