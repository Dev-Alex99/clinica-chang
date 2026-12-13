import type { EncounterStatus } from "@/db/schema/enums";
import { Button, ButtonLink } from "@/components/ui/button";
import { CalendarIcon, ChevronLeftIcon, LockIcon } from "@/components/ui/icons";
import { StatusBadge } from "@/components/ui/status-badge";
import { UnsavedWorkLeaveGuard } from "@/components/shared/unsaved-work-leave-guard";
import { DraftStatus } from "../draft-status";
import { PsychologySignConfirmDialog } from "../psychology-sign-confirm-bar";
import {
  BIOLOGICAL_SEX_LABELS,
  calculateAgeYears,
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
  /** The confirmation was opened from "Assinar e finalizar…". */
  readonly finishAfterSign: boolean;
  readonly onSchedule: () => void;
  readonly onSaveDraft: () => void;
  /** Opens the signature confirmation; `finish` is "Assinar e finalizar…". */
  readonly onRequestSign: (finish: boolean) => void;
  readonly onCancelSign: () => void;
  /** `finish`: finish the encounter once the record is signed. */
  readonly onConfirmSign: (finish: boolean) => void;
  readonly onStartEncounter: () => void;
  readonly onFinishEncounter: () => void;
}

interface MainAction {
  readonly label: string;
  readonly loading: boolean;
  readonly disabled: boolean;
  readonly onClick: () => void;
}

/**
 * The header's one main action (spec 05, D5): start the session, sign and finish it, or finish
 * an already signed one. "Assinar registro…" leads only where finishing is not possible.
 */
function mainAction(props: PsychologyWorkspaceHeaderProps): MainAction | null {
  const { encounterStatus, isSigned, isLoadingData, hasLoadError, isSaving, isSigning } = props;
  const signBlocked = isLoadingData || hasLoadError || isSaving || isSigning;
  if (encounterStatus === "CALLED") {
    return {
      label: "Iniciar atendimento",
      loading: props.isTransitioning,
      disabled: props.isTransitioning,
      onClick: props.onStartEncounter,
    };
  }
  if (encounterStatus === "IN_PROGRESS") {
    return isSigned
      ? {
          label: "Finalizar atendimento",
          loading: props.isTransitioning,
          disabled: props.isTransitioning,
          onClick: props.onFinishEncounter,
        }
      : {
          label: "Assinar e finalizar…",
          loading: props.isTransitioning,
          disabled: props.isTransitioning || signBlocked || props.showSignConfirm,
          onClick: () => props.onRequestSign(true),
        };
  }
  if (isSigned || hasLoadError) {
    return null;
  }
  return {
    label: "Assinar registro…",
    loading: false,
    disabled: signBlocked || props.showSignConfirm,
    onClick: () => props.onRequestSign(false),
  };
}

/**
 * Sticky bar of the psychology workspace: CRP confidentiality ribbon, patient and encounter,
 * the draft status, and one main action with the signature confirmation.
 */
export function PsychologyWorkspaceHeader(props: PsychologyWorkspaceHeaderProps) {
  const { actor, encounter, patient, encounterStatus, isSigned, hasLoadError, draftStatus } = props;
  const patientDisplayName = patient.socialName ?? patient.fullName;
  const patientAge = calculateAgeYears(patient.birthDate);
  const primary = mainAction(props);
  const canSignInCalled = encounterStatus === "CALLED" && !isSigned && !hasLoadError;
  const saveBlocked = props.isLoadingData || props.isSaving || props.isSigning;
  return (
    <header
      aria-label="Cabeçalho do prontuário psicológico sigiloso"
      className="z-20 overflow-hidden rounded-lg border border-neutral-200 bg-white lg:sticky lg:top-app-header"
    >
      {/* The CRP ribbon: the confidentiality of this screen is never out of sight. */}
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 bg-primary-800 px-4 py-1.5 text-white">
        <p className="flex items-center gap-2 text-xs font-semibold">
          <span className="text-primary-200">
            <LockIcon size="sm" />
          </span>
          Prontuário psicológico • Acesso restrito (CRP)
        </p>
        <span className="rounded-full border border-primary-400 px-2 py-0.5 text-xs font-semibold tabular-nums text-primary-50">
          {actor.councilType ?? "CRP"} {actor.councilNumber ?? "Ativo"}
        </span>
      </div>

      <div className="flex flex-col gap-3 px-4 py-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-0 space-y-1.5">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
            <ButtonLink href="/atendimento" variant="ghost" size="sm" icon={<ChevronLeftIcon />}>
              Início
            </ButtonLink>
            <h1 className="min-w-0 text-lg font-semibold text-neutral-900">
              {patientDisplayName}
              {patient.socialName !== null && patient.socialName !== patient.fullName && (
                <span className="ml-1.5 text-sm font-normal text-neutral-600">
                  (Registro civil: {patient.fullName})
                </span>
              )}
            </h1>
            <span className="rounded-full border border-neutral-200 bg-neutral-100 px-2 py-0.5 text-xs font-medium tabular-nums text-neutral-800">
              Senha {encounter.queueNumber}
            </span>
            <span className="rounded-full border border-neutral-200 bg-white px-2 py-0.5 text-xs font-medium text-neutral-800">
              {encounter.roomCode} • {encounter.roomName}
            </span>
            <StatusBadge kind="encounter" status={encounterStatus} />
          </div>

          <dl className="flex flex-wrap items-center gap-x-4 gap-y-0.5 text-xs text-neutral-600 tabular-nums">
            <div className="flex gap-1">
              <dt className="font-medium text-neutral-800">Nasc.:</dt>
              <dd>
                {formatDateOnlyPtBr(patient.birthDate)}
                {patientAge !== null ? ` (${patientAge} anos)` : ""}
              </dd>
            </div>
            <div className="flex gap-1">
              <dt className="font-medium text-neutral-800">Sexo:</dt>
              <dd>{BIOLOGICAL_SEX_LABELS[patient.biologicalSex]}</dd>
            </div>
            {patient.cpfFormatted !== null && (
              <div className="flex gap-1">
                <dt className="font-medium text-neutral-800">CPF:</dt>
                <dd>{patient.cpfFormatted}</dd>
              </div>
            )}
            <div className="flex gap-1">
              <dt className="font-medium text-neutral-800">Especialidade:</dt>
              <dd>{encounter.specialtyName}</dd>
            </div>
            <div className="flex gap-1">
              <dt className="font-medium text-neutral-800">Check-in:</dt>
              <dd>{formatDateTimeBahia(encounter.checkedInAt)}</dd>
            </div>
          </dl>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {!isSigned && !hasLoadError && (
            <>
              <DraftStatus
                isSaving={props.isSaving}
                isDirty={draftStatus.isDirty}
                lastSavedAt={draftStatus.lastSavedAt}
                problem={draftStatus.problem}
              />
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  if (!saveBlocked) props.onSaveDraft();
                }}
                // Not `disabled`: a disabled button drops the focus of whoever pressed it.
                aria-disabled={saveBlocked || undefined}
              >
                Salvar rascunho
              </Button>
            </>
          )}
          <Button variant="secondary" size="sm" icon={<CalendarIcon />} onClick={props.onSchedule}>
            Agendar retorno
          </Button>
          {canSignInCalled && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => props.onRequestSign(false)}
              disabled={props.isLoadingData || props.isSaving || props.isSigning}
            >
              Assinar registro…
            </Button>
          )}
          {primary !== null && (
            <Button
              variant="primary"
              size="sm"
              onClick={primary.onClick}
              disabled={primary.disabled}
              loading={primary.loading}
            >
              {primary.label}
            </Button>
          )}
        </div>
      </div>

      {props.showSignConfirm && !isSigned && (
        <PsychologySignConfirmDialog
          isBusy={props.isSigning || props.isSaving || props.isTransitioning}
          offerFinish={props.finishAfterSign}
          onCancel={props.onCancelSign}
          onConfirm={props.onConfirmSign}
        />
      )}
      {/* The header shows the draft's save state, so it also guards leaving with it unsaved. */}
      <UnsavedWorkLeaveGuard />
    </header>
  );
}
