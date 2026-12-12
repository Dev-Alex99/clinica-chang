"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { ReactNode } from "react";
import type { EncounterStatus } from "@/db/schema/enums";
import { QUEUE_VISIT_TYPE_LABELS } from "@/components/shared/queue-visit-facts";
import { VitalFlagChips } from "@/components/shared/triage/vital-flag-chips";
import { ButtonLink } from "@/components/ui/button";
import { ChevronLeftIcon } from "@/components/ui/icons";
import { StatusBadge } from "@/components/ui/status-badge";
import { subscribePatientSafetyChanged } from "@/lib/client/patient-safety";
import { AllergiesBanner } from "./allergies-banner";
import { CriticalResultsAlert } from "./critical-results-alert";
import { PatientSummaryPanel } from "./patient-summary-panel";
import { formatBirthDatePtBr, formatCpf } from "./types";
import type { EncounterWorkspaceData } from "./types";
import { useEncounterHeaderHeight } from "./use-encounter-header-height";
import { usePatientSummary } from "./use-patient-summary";

const BIOLOGICAL_SEX_LABELS = {
  FEMALE: "Feminino",
  MALE: "Masculino",
  INTERSEX: "Intersexo",
  UNKNOWN: "Sexo não informado",
} as const;

const FACT_CHIP_CLASS =
  "inline-flex items-center rounded-full border border-neutral-200 bg-neutral-50 px-2 py-0.5 font-medium text-neutral-800";

interface EncounterHeaderProps {
  readonly encounter: EncounterWorkspaceData;
  readonly encounterStatus: EncounterStatus;
  readonly isSigned: boolean;
  /** Bumped by the workspace after a change it made to the summary, such as a promoted problem. */
  readonly summaryRefreshKey?: number;
  /** "Agendar retorno" and "Encaminhar": below `sm` they fold with the summary. */
  readonly secondaryActions?: ReactNode;
  /** The always-reachable actions on the right of the patient's identity, primary last. */
  readonly children: ReactNode;
}

/**
 * The patient's sticky bar (spec 05, D4 and D5): identity, the encounter's status and actions, and
 * under them the allergies and critical results, which never scroll out of view. The patient
 * summary follows as its own panel, which scrolls with the page; below `lg` it folds behind
 * "Ver resumo" (also `Alt+S`), and below `sm` the visit's details and the secondary actions fold
 * with it. From `lg` the identity and the actions share one row.
 */
export function EncounterHeader({
  encounter,
  encounterStatus,
  isSigned,
  summaryRefreshKey = 0,
  secondaryActions,
  children,
}: EncounterHeaderProps) {
  const { patient } = encounter;
  const displayName = patient.socialName ?? patient.fullName;
  const formattedCpf = formatCpf(patient.cpf);
  const summaryId = useId();
  const [isSummaryOpen, setIsSummaryOpen] = useState(false);
  const { state, reload } = usePatientSummary(
    patient.id,
    encounter.id,
    `${isSigned ? "signed" : "draft"}:${summaryRefreshKey}`,
  );
  const summary = state.kind === "loaded" ? state.summary : null;
  const visit = summary?.visit ?? null;
  const foldedBelowSm = isSummaryOpen ? "flex" : "hidden sm:flex";
  const headerRef = useRef<HTMLElement | null>(null);
  useEncounterHeaderHeight(headerRef);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent): void {
      if (event.altKey && !event.ctrlKey && !event.metaKey && event.key.toLowerCase() === "s") {
        event.preventDefault();
        setIsSummaryOpen((open) => !open);
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  // A prescription issued or revoked, or an allergy or medication edited, changes the summary.
  useEffect(() => subscribePatientSafetyChanged(() => void reload()), [reload]);

  return (
    <>
      <header
        ref={headerRef}
        className="sticky top-app-header z-20 rounded-lg border border-neutral-200 bg-white/95 shadow-sm backdrop-blur-xs"
      >
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2.5">
          <div className="flex min-w-48 flex-1 basis-0 items-start gap-2">
            <ButtonLink href="/atendimento" variant="ghost" size="sm" icon={<ChevronLeftIcon />}>
              Fila
            </ButtonLink>
            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 pt-0.5">
              <h1 className="text-lg font-semibold leading-tight text-neutral-900">
                {displayName}
              </h1>
              <StatusBadge kind="encounter" status={encounterStatus} />
              {isSigned && <StatusBadge kind="record" status="SIGNED" />}
              <button
                type="button"
                aria-expanded={isSummaryOpen}
                aria-controls={summaryId}
                aria-keyshortcuts="Alt+S"
                onClick={() => {
                  setIsSummaryOpen((open) => !open);
                }}
                className="inline-flex h-8 items-center rounded-md px-2 text-sm font-medium text-primary-700 hover:bg-primary-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-600 pointer-coarse:min-h-11 lg:hidden"
              >
                Ver resumo
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2">
            {secondaryActions !== undefined && (
              <div className={`${foldedBelowSm} flex-wrap gap-2`}>{secondaryActions}</div>
            )}
            {children}
          </div>

          <div
            className={`${foldedBelowSm} basis-full flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-neutral-700`}
          >
            {patient.socialName !== null && <span>Civil: {patient.fullName}</span>}
            <span className="tabular-nums">
              {summary !== null ? `${summary.patient.ageLabel} · ` : ""}
              {summary !== null ? `${BIOLOGICAL_SEX_LABELS[summary.patient.biologicalSex]} · ` : ""}
              {formatBirthDatePtBr(patient.birthDate)}
            </span>
            {formattedCpf !== null && <span className="tabular-nums">CPF {formattedCpf}</span>}
            <span className="font-mono font-semibold text-neutral-900">
              Senha {encounter.queueNumber}
            </span>
            <span className={FACT_CHIP_CLASS}>{encounter.specialty.namePt}</span>
            <span className={FACT_CHIP_CLASS}>{encounter.roomNamePt}</span>
            {visit !== null && (
              <span className={FACT_CHIP_CLASS}>
                {QUEUE_VISIT_TYPE_LABELS[visit.appointmentType]}
              </span>
            )}
            {visit !== null && visit.receptionNote !== null && (
              <span className="italic">{visit.receptionNote}</span>
            )}
            {visit !== null && visit.triage !== null && (
              <span className="inline-flex flex-wrap items-center gap-1.5 text-neutral-900">
                <span className="font-semibold">{`Motivo (triagem): ${visit.triage.chiefComplaint}`}</span>
                <VitalFlagChips flags={visit.triage.flags} />
              </span>
            )}
          </div>
        </div>

        <AllergiesBanner patientId={patient.id} embedded />
        <CriticalResultsAlert pending={summary?.medical?.pendingResults ?? null} />
      </header>

      <div id={summaryId} className={isSummaryOpen ? "block" : "hidden lg:block"}>
        <PatientSummaryPanel patientId={patient.id} state={state} onChanged={reload} />
      </div>
    </>
  );
}
