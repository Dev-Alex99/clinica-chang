"use client";

import { ConditionsStrip } from "./conditions-strip";
import { formatClinicDate, LatestVitalSignsCard } from "./latest-vital-signs-card";
import { MedicationsStrip } from "./medications-strip";
import type {
  PatientSummaryMedicalDto,
  PatientSummaryState,
  SummaryListStatus,
} from "./use-patient-summary";
import { CriticalBadge } from "@/components/ui/clinical-badges";
import { Panel } from "@/components/ui/panel";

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
      <p className="text-sm text-neutral-600">Primeira consulta médica registrada nesta clínica.</p>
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
  return <p className="text-sm text-neutral-900">{parts.join(" · ")}</p>;
}

function PendingResults({
  pending,
}: {
  readonly pending: PatientSummaryMedicalDto["pendingResults"];
}) {
  if (pending.awaitingResult === 0 && pending.awaitingReview === 0) {
    return <p className="text-sm text-neutral-600">Nenhum exame pendente.</p>;
  }
  return (
    <div className="space-y-1 text-sm text-neutral-900">
      <p className="font-semibold">{`${pending.awaitingResult} aguardando resultado · ${pending.awaitingReview} para revisar`}</p>
      <ul className="space-y-0.5">
        {pending.recent.map((exam) => (
          <li key={exam.examOrderId} className="text-neutral-800">
            {exam.examName} — {PENDING_STATUS_LABELS[exam.status]}
            {exam.resultDate !== null ? ` (${exam.resultDate.split("-").reverse().join("/")})` : ""}
            {exam.criticalValues ? (
              <CriticalBadge className="ml-1" />
            ) : (
              exam.abnormalValues && (
                <span className="ml-1 rounded-full border border-warning-300 bg-warning-50 px-1.5 text-xs font-semibold text-warning-900">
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
  readonly patientId: string;
  readonly state: PatientSummaryState;
  readonly onChanged: () => Promise<void>;
}

const HEADING_CLASS = "mb-1 text-sm font-semibold text-neutral-900";

/**
 * The medical part of the patient summary under the workspace header, as a Panel: last consult,
 * latest vital signs, pending results and the problem and medication strips, which keep their
 * actions. A critical result also shows in the header's sticky alerts.
 */
export function PatientSummaryPanel({ patientId, state, onChanged }: PatientSummaryPanelProps) {
  const status: SummaryListStatus = state.kind;
  const medical =
    state.kind === "loaded" ? (state.summary.medical ?? EMPTY_MEDICAL) : EMPTY_MEDICAL;

  return (
    <Panel title="Resumo do paciente">
      {state.kind === "loaded" && state.summary.medical !== null && (
        <div className="grid gap-4 pb-3 lg:grid-cols-3">
          <div>
            <h3 className={HEADING_CLASS}>Última consulta</h3>
            <LastVisitLine lastVisit={medical.lastVisit} />
          </div>
          <LatestVitalSignsCard measurements={medical.lastVitals} />
          <div>
            <h3 className={HEADING_CLASS}>Exames pendentes</h3>
            <PendingResults pending={medical.pendingResults} />
          </div>
        </div>
      )}
      {state.kind === "error" && (
        <p role="alert" className="pb-3 text-sm font-semibold text-danger-800">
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
    </Panel>
  );
}
