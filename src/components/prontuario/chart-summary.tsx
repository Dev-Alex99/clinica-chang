"use client";

import { AllergiesBanner } from "@/components/atendimento/clinical/allergies-banner";
import { CriticalResultsAlert } from "@/components/atendimento/clinical/critical-results-alert";
import {
  formatClinicDate,
  LatestVitalSignsCard,
} from "@/components/atendimento/clinical/latest-vital-signs-card";
import { formatBirthDatePtBr } from "@/components/atendimento/clinical/types";
import type {
  PatientSummaryDto,
  PatientSummaryMedicalDto,
} from "@/components/atendimento/clinical/use-patient-summary";
import { ButtonLink } from "@/components/ui/button";
import { CriticalBadge } from "@/components/ui/clinical-badges";
import { ChevronLeftIcon, LockIcon } from "@/components/ui/icons";
import { Panel } from "@/components/ui/panel";

const BIOLOGICAL_SEX_LABELS = {
  FEMALE: "Feminino",
  MALE: "Masculino",
  INTERSEX: "Intersexo",
  UNKNOWN: "Sexo não informado",
} as const;

const PENDING_STATUS_LABELS = {
  PENDING: "aguardando resultado",
  RESULT_RECEIVED: "resultado para revisar",
  REVIEWED: "revisado",
  CANCELLED: "cancelado",
} as const;

const HEADING_CLASS = "mb-1 text-sm font-semibold text-neutral-900";
const MUTED_CLASS = "text-sm text-neutral-600";

interface ChartHeaderProps {
  readonly summary: PatientSummaryDto;
  /** The medical chart shows the allergies and critical results; the psychologist's does not. */
  readonly showMedicalAlerts: boolean;
}

/**
 * The patient's sticky bar in the read-only chart, shaped like the workspace's (spec 05, D4):
 * identity and a "Somente leitura" mark, and under them the allergies and critical results,
 * which never scroll out of view.
 */
export function ChartHeader({ summary, showMedicalAlerts }: ChartHeaderProps) {
  const { patient } = summary;
  return (
    <header className="sticky top-app-header z-20 rounded-lg border border-neutral-200 bg-white/95 shadow-sm backdrop-blur-xs">
      <div className="flex flex-wrap items-start gap-x-4 gap-y-2 px-4 py-2.5">
        <ButtonLink href="/atendimento" variant="ghost" size="sm" icon={<ChevronLeftIcon />}>
          Início
        </ButtonLink>
        <div className="flex min-w-0 flex-1 flex-col gap-1 pt-0.5">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <h1 className="text-lg font-semibold leading-tight text-neutral-900">
              {patient.displayName}
            </h1>
            <span className="inline-flex items-center gap-1 rounded-full border border-neutral-300 bg-neutral-100 px-2 py-0.5 text-xs font-semibold text-neutral-800">
              <LockIcon size="sm" />
              Somente leitura
            </span>
          </div>
          <p className="text-xs tabular-nums text-neutral-700">
            {`${patient.ageLabel} · ${BIOLOGICAL_SEX_LABELS[patient.biologicalSex]} · ${formatBirthDatePtBr(patient.birthDate)}`}
          </p>
        </div>
      </div>
      {showMedicalAlerts && (
        <>
          <AllergiesBanner patientId={patient.id} embedded readOnly />
          <CriticalResultsAlert pending={summary.medical?.pendingResults ?? null} />
        </>
      )}
    </header>
  );
}

function LastVisitLine({
  lastVisit,
}: {
  readonly lastVisit: PatientSummaryMedicalDto["lastVisit"];
}) {
  if (lastVisit === null) {
    return <p className={MUTED_CLASS}>Nenhuma consulta médica anterior nesta clínica.</p>;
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
    return <p className={MUTED_CLASS}>Nenhum exame pendente.</p>;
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

function ReadOnlyList({
  title,
  items,
  empty,
}: {
  readonly title: string;
  readonly items: readonly { readonly id: string; readonly text: string }[];
  readonly empty: string;
}) {
  return (
    <div>
      <h3 className={HEADING_CLASS}>{title}</h3>
      {items.length === 0 ? (
        <p className={MUTED_CLASS}>{empty}</p>
      ) : (
        <ul className="space-y-1 text-sm text-neutral-900">
          {items.map((item) => (
            <li key={item.id}>{item.text}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** The medical summary as the workspace shows it, without its problem and medication actions. */
export function ChartSummaryPanel({ medical }: { readonly medical: PatientSummaryMedicalDto }) {
  return (
    <Panel title="Resumo do paciente">
      <div className="grid gap-4 lg:grid-cols-3">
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
      <div className="mt-4 grid gap-4 border-t border-neutral-100 pt-4 md:grid-cols-2">
        <ReadOnlyList
          title="Problemas ativos"
          items={medical.activeProblems.map((problem) => ({
            id: problem.id,
            text: [problem.code, problem.description].filter(Boolean).join(" "),
          }))}
          empty="Nenhum problema ativo."
        />
        <ReadOnlyList
          title="Medicamentos em uso"
          items={medical.currentMedications.map((medication) => ({
            id: medication.id,
            text: [medication.name, medication.dosage, medication.frequency]
              .filter(Boolean)
              .join(" · "),
          }))}
          empty="Nenhum medicamento em uso."
        />
      </div>
    </Panel>
  );
}
