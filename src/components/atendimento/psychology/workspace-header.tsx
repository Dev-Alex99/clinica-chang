import Link from "next/link";
import type { EncounterStatus } from "@/db/schema/enums";
import { DraftStatus } from "../draft-status";
import { PsychologySignConfirmBar } from "../psychology-sign-confirm-bar";
import {
  BIOLOGICAL_SEX_LABELS,
  calculateAgeYears,
  ENCOUNTER_STATUS_LABELS,
  formatDateOnlyPtBr,
  formatDateTimeBahia,
} from "./workspace-model";
import type {
  PsychologyWorkspaceActor,
  PsychologyWorkspaceEncounter,
  PsychologyWorkspacePatient,
} from "./workspace-model";

export interface PsychologyWorkspaceHeaderProps {
  readonly actor: PsychologyWorkspaceActor;
  readonly encounter: PsychologyWorkspaceEncounter;
  readonly patient: PsychologyWorkspacePatient;
  readonly encounterStatus: EncounterStatus;
  readonly isSigned: boolean;
  readonly hasLoadError: boolean;
  readonly isLoadingData: boolean;
  readonly isSaving: boolean;
  readonly isSigning: boolean;
  readonly isTransitioning: boolean;
  readonly draftStatus: {
    readonly isDirty: boolean;
    readonly lastSavedAt: Date | null;
    readonly problem: string | null;
  };
  readonly showSignConfirm: boolean;
  readonly finishAfterSign: boolean;
  readonly onSchedule: () => void;
  readonly onSaveDraft: () => void;
  /** Opens the signature confirmation; `finish` is "Assinar e finalizar". */
  readonly onRequestSign: (finish: boolean) => void;
  readonly onCancelSign: () => void;
  readonly onConfirmSign: () => void;
  readonly onStartEncounter: () => void;
  readonly onFinishEncounter: () => void;
}

/**
 * Sticky bar of the psychology workspace: CRP confidentiality ribbon, patient and encounter,
 * draft status, and the signature and encounter actions with the inline signature confirmation.
 */
export function PsychologyWorkspaceHeader({
  actor,
  encounter,
  patient,
  encounterStatus,
  isSigned,
  hasLoadError,
  isLoadingData,
  isSaving,
  isSigning,
  isTransitioning,
  draftStatus,
  showSignConfirm,
  finishAfterSign,
  onSchedule,
  onSaveDraft,
  onRequestSign,
  onCancelSign,
  onConfirmSign,
  onStartEncounter,
  onFinishEncounter,
}: PsychologyWorkspaceHeaderProps) {
  const patientDisplayName = patient.socialName ?? patient.fullName;
  const patientAge = calculateAgeYears(patient.birthDate);
  return (
    <header
      aria-label="Cabeçalho do prontuário psicológico sigiloso"
      className="sticky top-14 z-20 overflow-hidden rounded-2xl border border-neutral-200 bg-white shadow-sm"
    >
      {/* 1-line Dark-Navy CRP Confidentiality Ribbon */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-primary-600 px-4 py-1.5 text-white">
        <div className="flex items-center gap-2 text-xs font-semibold tracking-tight">
          <svg
            aria-hidden="true"
            className="h-3.5 w-3.5 shrink-0 text-primary-200"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
            <path d="M7 11V7a5 5 0 0 1 10 0v4" />
          </svg>
          <span>Prontuário Psicológico • Acesso restrito (CRP)</span>
        </div>
        <span className="inline-flex items-center rounded-full border border-primary-300/40 bg-primary-600/50 px-2.5 py-0.5 text-[11px] font-semibold tabular-nums text-primary-50">
          {actor.councilType ?? "CRP"} {actor.councilNumber ?? "Ativo"}
        </span>
      </div>

      {/* Compact Patient + Encounter Action Bar */}
      <div className="flex flex-col gap-2.5 px-4 py-2.5 lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href="/atendimento"
              className="inline-flex items-center gap-1 rounded-md border border-neutral-200 bg-primary-50 px-2.5 py-1 text-xs font-semibold text-primary-700 transition-colors hover:bg-primary-200/40 hover:text-neutral-900"
            >
              ← Minha Fila
            </Link>
            <h1 className="truncate text-base font-bold tracking-tight text-neutral-900">
              {patientDisplayName}
              {patient.socialName !== null && patient.socialName !== patient.fullName && (
                <span className="ml-1.5 text-xs font-normal text-neutral-500">
                  (Registro civil: {patient.fullName})
                </span>
              )}
            </h1>
            <span className="inline-flex items-center rounded-full bg-primary-600 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-white">
              Senha {encounter.queueNumber}
            </span>
            <span className="inline-flex items-center rounded-full border border-neutral-200 bg-neutral-50 px-2 py-0.5 text-[11px] font-semibold text-neutral-900">
              {encounter.roomCode} • {encounter.roomName}
            </span>
            <span
              className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                encounterStatus === "FINISHED"
                  ? "bg-success-50 text-success-800 ring-1 ring-success-200"
                  : encounterStatus === "IN_PROGRESS"
                    ? "bg-primary-50 text-primary-700 ring-1 ring-accent"
                    : "bg-warning-50 text-warning-800 ring-1 ring-warning-200"
              }`}
            >
              {ENCOUNTER_STATUS_LABELS[encounterStatus]}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-neutral-600 tabular-nums">
            <span>
              <strong className="font-semibold text-neutral-900">Nasc.:</strong>{" "}
              {formatDateOnlyPtBr(patient.birthDate)}
              {patientAge !== null ? ` (${patientAge} anos)` : ""}
            </span>
            <span>
              <strong className="font-semibold text-neutral-900">Sexo:</strong>{" "}
              {BIOLOGICAL_SEX_LABELS[patient.biologicalSex]}
            </span>
            {patient.cpfFormatted !== null && (
              <span>
                <strong className="font-semibold text-neutral-900">CPF:</strong>{" "}
                {patient.cpfFormatted}
              </span>
            )}
            <span>
              <strong className="font-semibold text-neutral-900">Especialidade:</strong>{" "}
              {encounter.specialtyName}
            </span>
            <span>
              <strong className="font-semibold text-neutral-900">Check-in:</strong>{" "}
              {formatDateTimeBahia(encounter.checkedInAt)}
            </span>
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onSchedule}
            className="inline-flex min-h-8 items-center justify-center gap-1.5 rounded-lg border border-primary-600 bg-primary-50 px-3 py-1.5 text-xs font-semibold text-primary-700 transition-colors hover:bg-primary-100 hover:text-neutral-900"
          >
            <svg
              aria-hidden="true"
              className="h-3.5 w-3.5 shrink-0"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
              <line x1="16" y1="2" x2="16" y2="6" />
              <line x1="8" y1="2" x2="8" y2="6" />
              <line x1="3" y1="10" x2="21" y2="10" />
            </svg>
            <span>Agendar Retorno</span>
          </button>

          {!isSigned && !hasLoadError && (
            <>
              <DraftStatus
                isSaving={isSaving}
                isDirty={draftStatus.isDirty}
                lastSavedAt={draftStatus.lastSavedAt}
                problem={draftStatus.problem}
              />
              <button
                type="button"
                onClick={onSaveDraft}
                disabled={isLoadingData || isSaving || isSigning}
                className="inline-flex min-h-8 items-center justify-center rounded-lg border border-neutral-200 bg-primary-50 px-3 py-1.5 text-xs font-semibold text-primary-700 transition-colors hover:bg-primary-200/40 hover:text-neutral-900 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {isSaving ? "Salvando..." : "Salvar Rascunho"}
              </button>
              <button
                type="button"
                onClick={() => onRequestSign(false)}
                disabled={isLoadingData || isSaving || isSigning || showSignConfirm}
                className="inline-flex min-h-8 items-center justify-center rounded-lg bg-primary-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-primary-700 disabled:cursor-not-allowed disabled:opacity-60"
              >
                Assinar Registro
              </button>
            </>
          )}

          {encounterStatus === "CALLED" && (
            <button
              type="button"
              onClick={onStartEncounter}
              disabled={isTransitioning}
              className="inline-flex min-h-8 items-center justify-center rounded-lg bg-primary-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-primary-700 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isTransitioning ? "Atualizando..." : "Iniciar Atendimento"}
            </button>
          )}

          {encounterStatus === "IN_PROGRESS" && (
            <button
              type="button"
              onClick={() => {
                if (isSigned) {
                  onFinishEncounter();
                  return;
                }
                onRequestSign(true);
              }}
              disabled={
                isTransitioning ||
                (!isSigned && (isLoadingData || hasLoadError || isSaving || isSigning))
              }
              className="inline-flex min-h-8 items-center justify-center rounded-lg bg-primary-600 px-3 py-1.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-primary-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isTransitioning
                ? "Finalizando..."
                : isSigned
                  ? "Finalizar Atendimento"
                  : "Assinar e finalizar"}
            </button>
          )}
        </div>
      </div>

      {/* Inline Permanent Signature Confirmation inside Sticky Bar */}
      {showSignConfirm && !isSigned && (
        <PsychologySignConfirmBar
          isBusy={isSigning || isSaving}
          isSigning={isSigning}
          finishAfterSign={finishAfterSign}
          onCancel={onCancelSign}
          onConfirm={onConfirmSign}
        />
      )}
    </header>
  );
}
