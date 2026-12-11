"use client";

import { ConditionsStrip } from "./conditions-strip";
import { formatClinicDate, LatestVitalSignsCard } from "./latest-vital-signs-card";
import { MedicationsStrip } from "./medications-strip";
import type {
  PatientSummaryMedicalDto,
  PatientSummaryState,
  SummaryListStatus,
} from "./use-patient-summary";

const EMPTY_MEDICAL: PatientSummaryMedicalDto = {
  lastVisit: null,
  lastVitals: [],
  activeProblems: [],
  currentMedications: [],
  pendingResults: { awaitingResult: 0, awaitingReview: 0, recent: [] },
};

const PENDING_STATUS_LABELS = {
  PENDING: "aguardando resultado",
  RESULT_RECEIVED: "resultado para revisar",
  REVIEWED: "revisado",
  CANCELLED: "cancelado",
} as const;

function LastVisitLine({
  lastVisit,
}: {
  readonly lastVisit: PatientSummaryMedicalDto["lastVisit"];
}) {
  if (lastVisit === null) {
    return (
      <p className="text-xs text-[#263547]/70">
        Primeira consulta médica registrada nesta clínica.
      </p>
    );
  }
  const parts = [
    formatClinicDate(lastVisit.date),
    lastVisit.specialtyName,
    lastVisit.professionalName,
  ];
  if (lastVisit.primaryCid10 !== null) {
    parts.push(`${lastVisit.primaryCid10.code} ${lastVisit.primaryCid10.description}`);
  }
  return <p className="text-xs text-[#263547]">{parts.join(" · ")}</p>;
}

function PendingResults({
  pending,
}: {
  readonly pending: PatientSummaryMedicalDto["pendingResults"];
}) {
  if (pending.awaitingResult === 0 && pending.awaitingReview === 0) {
    return <p className="text-xs text-[#263547]/70">Nenhum exame pendente.</p>;
  }
  return (
    <div className="space-y-0.5 text-xs text-[#263547]">
      <p className="font-semibold">{`${pending.awaitingResult} aguardando resultado · ${pending.awaitingReview} para revisar`}</p>
      <ul className="space-y-0.5">
        {pending.recent.map((exam) => (
          <li key={exam.examOrderId} className="text-[11px] text-[#263547]/80">
            {exam.examName} — {PENDING_STATUS_LABELS[exam.status]}
            {exam.resultDate !== null ? ` (${exam.resultDate.split("-").reverse().join("/")})` : ""}
            {exam.criticalValues ? (
              <span className="ml-1 rounded-full border border-red-400 bg-red-50 px-1.5 text-[10px] font-bold text-red-800">
                Valor crítico
              </span>
            ) : (
              exam.abnormalValues && (
                <span className="ml-1 rounded-full border border-amber-300 bg-amber-50 px-1.5 text-[10px] font-semibold text-amber-900">
                  Valores alterados
                </span>
              )
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

interface PatientSummaryPanelProps {
  readonly id: string;
  readonly patientId: string;
  readonly state: PatientSummaryState;
  /** Below `lg` the panel folds behind "Ver resumo"; from `lg` it is always shown. */
  readonly isOpen: boolean;
  readonly onChanged: () => Promise<void>;
}

/**
 * The medical part of the patient summary under the workspace header: last consult, latest vital
 * signs, pending results and the problem and medication strips, which keep their actions.
 */
export function PatientSummaryPanel({
  id,
  patientId,
  state,
  isOpen,
  onChanged,
}: PatientSummaryPanelProps) {
  const status: SummaryListStatus = state.kind;
  const medical =
    state.kind === "loaded" ? (state.summary.medical ?? EMPTY_MEDICAL) : EMPTY_MEDICAL;

  return (
    <section
      id={id}
      aria-label="Resumo do paciente"
      className={isOpen ? "block" : "hidden lg:block"}
    >
      {state.kind === "loaded" && state.summary.medical !== null && (
        <div className="grid gap-2 border-t border-[#E6F6F8] px-4 py-2 lg:grid-cols-3">
          <div>
            <h2 className="text-[11px] font-bold uppercase tracking-wide text-[#263547]/80">
              Última consulta
            </h2>
            <LastVisitLine lastVisit={medical.lastVisit} />
          </div>
          <LatestVitalSignsCard measurements={medical.lastVitals} />
          <div>
            <h2 className="text-[11px] font-bold uppercase tracking-wide text-[#263547]/80">
              Exames pendentes
            </h2>
            <PendingResults pending={medical.pendingResults} />
          </div>
        </div>
      )}
      {state.kind === "error" && (
        <p
          role="alert"
          className="border-t border-[#E6F6F8] px-4 py-1.5 text-xs font-semibold text-red-800"
        >
          Não foi possível carregar o resumo do paciente.
        </p>
      )}
      <ConditionsStrip
        patientId={patientId}
        problems={medical.activeProblems}
        status={status}
        onChanged={onChanged}
      />
      <MedicationsStrip
        patientId={patientId}
        medications={medical.currentMedications}
        status={status}
        onChanged={onChanged}
      />
    </section>
  );
}
