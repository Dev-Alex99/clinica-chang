"use client";

import Link from "next/link";
import { useEffect, useId, useState } from "react";
import type { ReactNode } from "react";
import type { EncounterStatus } from "@/db/schema/enums";
import { QUEUE_VISIT_TYPE_LABELS } from "@/components/shared/queue-visit-facts";
import { subscribePatientSafetyChanged } from "@/lib/client/patient-safety";
import { VitalFlagChips } from "@/components/shared/triage/vital-flag-chips";
import { AllergiesBanner } from "./allergies-banner";
import { EncounterStatusBadge } from "./encounter-status-badge";
import { PatientSummaryPanel } from "./patient-summary-panel";
import { formatBirthDatePtBr, formatCpf } from "./types";
import type { EncounterWorkspaceData } from "./types";
import { usePatientSummary } from "./use-patient-summary";

const BIOLOGICAL_SEX_LABELS = {
  FEMALE: "Feminino",
  MALE: "Masculino",
  INTERSEX: "Intersexo",
  UNKNOWN: "Sexo não informado",
} as const;

interface EncounterHeaderProps {
  readonly encounter: EncounterWorkspaceData;
  readonly encounterStatus: EncounterStatus;
  readonly isSigned: boolean;
  /** Bumped by the workspace after a change it made to the summary, such as a promoted problem. */
  readonly summaryRefreshKey?: number;
  /** The always-reachable actions on the right of the patient's identity. */
  readonly children: ReactNode;
}

/**
 * Sticky bar with the patient's identity, the encounter's status, the actions, the alerts and the
 * patient summary (spec 03, D4), loaded in one request and again once the prontuário is signed.
 */
export function EncounterHeader({
  encounter,
  encounterStatus,
  isSigned,
  summaryRefreshKey = 0,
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
    <header className="sticky top-14 z-20 rounded-2xl border border-neutral-200 bg-white/95 shadow-sm backdrop-blur-xs">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5">
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
          <Link
            href="/atendimento"
            className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-neutral-200 bg-neutral-50 px-2.5 py-1 text-xs font-semibold text-primary-700 transition-colors hover:bg-primary-50 hover:text-neutral-900"
          >
            ← Fila
          </Link>

          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="truncate text-base font-bold tracking-tight text-neutral-900 sm:text-lg">
                {displayName}
              </h1>
              <EncounterStatusBadge status={encounterStatus} />
              {isSigned && (
                <span className="inline-flex items-center rounded-full border border-success-300 bg-success-100 px-2 py-0.5 text-[11px] font-bold text-success-900">
                  Assinado
                </span>
              )}
            </div>

            <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-neutral-900/80">
              {patient.socialName !== null && (
                <span className="text-neutral-500">Civil: {patient.fullName}</span>
              )}
              <span className="tabular-nums">
                {summary !== null ? `${summary.patient.ageLabel} · ` : ""}
                {summary !== null
                  ? `${BIOLOGICAL_SEX_LABELS[summary.patient.biologicalSex]} · `
                  : ""}
                {formatBirthDatePtBr(patient.birthDate)}
              </span>
              {formattedCpf !== null && <span className="tabular-nums">CPF {formattedCpf}</span>}
              <span className="rounded bg-primary-50 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-neutral-900">
                Senha {encounter.queueNumber}
              </span>
              <span className="inline-flex items-center rounded-full border border-primary-300 bg-primary-50 px-2 py-0.5 text-[11px] font-semibold text-primary-700">
                {encounter.specialty.namePt}
              </span>
              <span className="inline-flex items-center rounded-full border border-neutral-200 bg-neutral-50 px-2 py-0.5 text-[11px] font-semibold text-neutral-900">
                {encounter.roomNamePt}
              </span>
              {visit !== null && (
                <span className="inline-flex items-center rounded-full border border-neutral-200 bg-neutral-50 px-2 py-0.5 text-[11px] font-semibold text-neutral-900">
                  {QUEUE_VISIT_TYPE_LABELS[visit.appointmentType]}
                </span>
              )}
              {visit !== null && visit.receptionNote !== null && (
                <span className="italic text-neutral-900/80">{visit.receptionNote}</span>
              )}
              {visit !== null && visit.triage !== null && (
                <span className="inline-flex flex-wrap items-center gap-1.5 text-neutral-900">
                  <span className="font-semibold">{`Motivo (triagem): ${visit.triage.chiefComplaint}`}</span>
                  <VitalFlagChips flags={visit.triage.flags} />
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            aria-expanded={isSummaryOpen}
            aria-controls={summaryId}
            aria-keyshortcuts="Alt+S"
            onClick={() => {
              setIsSummaryOpen((open) => !open);
            }}
            className="inline-flex min-h-11 items-center rounded-lg border border-neutral-200 bg-white px-3 text-xs font-semibold text-primary-700 hover:bg-primary-50 lg:hidden"
          >
            Ver resumo
          </button>
          {children}
        </div>
      </div>

      <AllergiesBanner patientId={patient.id} embedded />
      <PatientSummaryPanel
        id={summaryId}
        patientId={patient.id}
        state={state}
        isOpen={isSummaryOpen}
        onChanged={reload}
      />
    </header>
  );
}
