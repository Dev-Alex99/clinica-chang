"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import type { EncounterStatus } from "@/db/schema/enums";
import { MEDICAL_FORM_KEY_LABELS } from "@/lib/clinical/specialty-form-key";
import type { MedicalFormKey } from "@/lib/clinical/specialty-form-key";
import { apiFetch } from "@/lib/client/api-fetch";
import { outcomeForStatus } from "@/lib/client/use-draft-autosave";
import type { PersistOutcome, SaveTrigger } from "@/lib/client/use-draft-autosave";
import { usePersistedFlag } from "@/lib/client/use-persisted-flag";
import {
  addDaysToIsoDate,
  formatShortDatePtBr,
  getTodayBahiaDateString,
  QuickScheduleModal,
} from "@/components/shared/quick-schedule-modal";
import { AddendumSection, SignedRecordBanner } from "./clinical/addendum-section";
import {
  clinicalRecordListResponseSchema,
  clinicalRecordResponseSchema,
  encounterFormKeySchema,
  encounterTransitionResponseSchema,
  specialtyFormMismatchResponseSchema,
  UNEXPECTED_RESPONSE_MESSAGE,
} from "./clinical/api-schemas";
import { ContextSidebar } from "./clinical/context-sidebar";
import { SpecialtyCopyForwardStrip } from "./clinical/copy-forward-controls";
import { uneditedCopiedSections } from "./clinical/copy-forward-draft";
import type { ContextSidebarHandle } from "./clinical/context-sidebar";
import { DraftAutosave } from "./clinical/draft-autosave";
import type { DraftAutosaveHandle } from "./clinical/draft-autosave";
import { createDraftStore } from "./clinical/draft-store";
import { EncounterActions, HEADER_ACTION_CLASS } from "./clinical/encounter-actions";
import { EncounterHeader } from "./clinical/encounter-header";
import { FeedbackMessage } from "./clinical/feedback-message";
import { FormMismatchNotice } from "./clinical/form-mismatch-notice";
import { usePromoteCode } from "./clinical/promote-code";
import { ReferralPopover, ScheduleReturnButton } from "./clinical/referral-popover";
import { SignConfirmModal } from "./clinical/sign-confirm-modal";
import { draftFollowUpDays, draftFromRecord, emptyDraft, recordPayloadFromDraft, serializeDraft } from "./clinical/soap-draft";
import { SoapEditor } from "./clinical/soap-editor";
import { SpecialtySection } from "./clinical/specialty-section";
import { proposedFollowUpDays } from "./clinical/close-encounter-dialog";
import { useCloseEncounter } from "./clinical/use-close-encounter";
import { appendObjectiveLine } from "./clinical/text-append";
import { extractApiErrorMessage } from "./clinical/types";
import type { ClinicalRecordDto, EncounterWorkspaceData } from "./clinical/types";
import { useCopyForwardSource } from "./clinical/use-copy-forward-source";
import { useWorkspaceShortcuts } from "./clinical/workspace-shortcuts";

interface ClinicalEncounterWorkspaceProps {
  readonly encounter: EncounterWorkspaceData;
}

/** Opens the workspace only with a known clinical form; it never guesses one from the specialty name. */
export function ClinicalEncounterWorkspace({ encounter }: ClinicalEncounterWorkspaceProps) {
  const formKey = encounterFormKeySchema.safeParse(encounter.formKey);
  if (!formKey.success) {
    return (
      <div role="alert" className="rounded-2xl border border-red-300 bg-red-50 p-8 text-center text-sm text-red-900">
        <p className="font-bold">O formulário clínico do atendimento não foi carregado</p>
        <p className="mt-1">{UNEXPECTED_RESPONSE_MESSAGE}</p>
      </div>
    );
  }
  return <EncounterWorkspace encounter={encounter} formKey={formKey.data} />;
}

const CONTEXT_SIDEBAR_ID = "encounter-context-sidebar";
const SIDEBAR_COLLAPSED_KEY = "clinica-chang:atendimento:sidebar-collapsed";

/**
 * The doctor's workspace. The draft lives in a {@link createDraftStore} store, so this component
 * does not re-render while the doctor types: only the edited section and the save indicator do.
 */
function EncounterWorkspace({
  encounter,
  formKey,
}: ClinicalEncounterWorkspaceProps & { readonly formKey: MedicalFormKey }) {
  const router = useRouter();
  const [store] = useState(() => createDraftStore(emptyDraft(formKey)));
  const autosaveRef = useRef<DraftAutosaveHandle | null>(null);
  const [editorId] = useState(() => crypto.randomUUID());

  const [encounterStatus, setEncounterStatus] = useState<EncounterStatus>(encounter.status);
  const [encounterVersion, setEncounterVersion] = useState<number>(encounter.version);
  const [isTransitioning, setIsTransitioning] = useState(false);

  const [record, setRecord] = useState<ClinicalRecordDto | null>(null);
  const recordRef = useRef<ClinicalRecordDto | null>(record);
  recordRef.current = record;
  const hasLoadedRecordRef = useRef(false);
  const [isLoadingRecord, setIsLoadingRecord] = useState(true);
  const [recordLoadError, setRecordLoadError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [saveProblem, setSaveProblem] = useState<string | null>(null);
  const [formMismatch, setFormMismatch] = useState<string | null>(null);
  const [isSigning, setIsSigning] = useState(false);
  const [showSignConfirmModal, setShowSignConfirmModal] = useState(false);

  const [feedbackError, setFeedbackError] = useState<string | null>(null);
  const [feedbackSuccess, setFeedbackSuccess] = useState<string | null>(null);
  const showFeedback = useCallback((error: string | null, success: string | null): void => {
    setFeedbackError(error);
    setFeedbackSuccess(success);
  }, []);

  const [isSidebarCollapsed, setSidebarCollapsed] = usePersistedFlag(SIDEBAR_COLLAPSED_KEY);
  const sidebarRef = useRef<ContextSidebarHandle | null>(null);
  useWorkspaceShortcuts(
    (type) => {
      setSidebarCollapsed(false);
      sidebarRef.current?.openDocument(type);
    },
    () => {
      if (encounterStatus === "IN_PROGRESS" && canEditDraft && !isSaving && !isSigning) {
        void closeEncounter.request(true);
      }
    },
  );

  const [showQuickScheduleModal, setShowQuickScheduleModal] = useState(false);
  const [quickScheduleDefaultDate, setQuickScheduleDefaultDate] = useState<string>(getTodayBahiaDateString);
  const [quickScheduleDefaultSpecialtyId, setQuickScheduleDefaultSpecialtyId] = useState<string>(
    encounter.specialty.id,
  );

  /** `null` days (no return proposed anywhere) opens the agenda on today. */
  function openQuickReturnSchedule(daysOffset: number | null, specialtyId: string): void {
    const safeDays = daysOffset !== null && Number.isInteger(daysOffset) && daysOffset >= 1 ? daysOffset : 0;
    setQuickScheduleDefaultDate(addDaysToIsoDate(getTodayBahiaDateString(), safeDays));
    setQuickScheduleDefaultSpecialtyId(
      specialtyId.trim().length > 0 ? specialtyId : encounter.specialty.id,
    );
    setShowQuickScheduleModal(true);
  }

  const [summaryRefreshKey, refreshSummary] = useReducer((count: number) => count + 1, 0);
  const promoteCode = usePromoteCode({
    ensureRecordId: async () =>
      recordRef.current?.id ?? ((await saveDraft("auto", true)) ? (recordRef.current?.id ?? null) : null),
    onPromoted: refreshSummary,
  });

  const isSigned = record?.status === "SIGNED";
  const canEditDraft = !isSigned && !isLoadingRecord && recordLoadError === null;
  const copySource = useCopyForwardSource(record?.id ?? null, canEditDraft);

  const hydrateFromRecord = useCallback(
    (loaded: ClinicalRecordDto): void => {
      const draft = draftFromRecord(loaded);
      recordRef.current = loaded;
      setRecord(loaded);
      store.replace(draft);
      autosaveRef.current?.resetBaseline(serializeDraft(draft));
    },
    [store],
  );

  const loadCurrentRecord = useCallback(async (): Promise<void> => {
    setIsLoadingRecord(true);
    setRecordLoadError(null);
    setFeedbackError(null);
    // A failed first load must never leave an editable blank form over an existing record.
    const reportFailure = (message: string): void => {
      if (hasLoadedRecordRef.current) {
        setFeedbackError(message);
      } else {
        setRecordLoadError(message);
      }
    };
    try {
      const response = await apiFetch(
        `/api/v1/clinical-records?encounterId=${encodeURIComponent(encounter.id)}&limit=1`,
        {
          method: "GET",
          credentials: "same-origin",
          cache: "no-store",
        },
      );
      const json: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        reportFailure(
          extractApiErrorMessage(json, "Não foi possível carregar o prontuário deste atendimento."),
        );
        return;
      }
      const parsed = clinicalRecordListResponseSchema.safeParse(json);
      if (!parsed.success) {
        reportFailure(UNEXPECTED_RESPONSE_MESSAGE);
        return;
      }
      const [first] = parsed.data.data;
      if (first !== undefined) {
        hydrateFromRecord(first);
      }
      hasLoadedRecordRef.current = true;
    } catch {
      reportFailure("Erro de comunicação ao carregar o prontuário clínico.");
    } finally {
      setIsLoadingRecord(false);
    }
  }, [encounter.id, hydrateFromRecord]);

  useEffect(() => {
    void loadCurrentRecord();
  }, [loadCurrentRecord]);

  /** Saves the draft in the store. Never replaces local fields: the user may still be typing. */
  async function persistDraft(trigger: SaveTrigger): Promise<PersistOutcome> {
    const isManual = trigger === "manual";
    const current = recordRef.current;
    const fail = (message: string, outcome: PersistOutcome): PersistOutcome => {
      setSaveProblem(message);
      if (isManual) {
        setFeedbackError(message);
      }
      return outcome;
    };

    setIsSaving(true);
    if (isManual) {
      showFeedback(null, null);
    }

    try {
      const draft = store.getSnapshot();
      const bodyPayload = recordPayloadFromDraft(draft);
      const url = current === null ? "/api/v1/clinical-records" : `/api/v1/clinical-records/${current.id}`;
      const requestBody =
        current === null
          ? { encounterId: encounter.id, patientId: encounter.patient.id, ...bodyPayload }
          : { ...bodyPayload, copyForward: draft.copyForward ?? undefined, expectedUpdatedAt: current.updatedAt, editorId };

      const response = await apiFetch(url, {
        method: current === null ? "POST" : "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(requestBody),
      });

      const json: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        const mismatch = specialtyFormMismatchResponseSchema.safeParse(json);
        if (mismatch.success) setFormMismatch(mismatch.data.error.message);
        return fail(extractApiErrorMessage(json, "Não foi possível salvar o rascunho."), outcomeForStatus(response.status));
      }

      const parsed = clinicalRecordResponseSchema.safeParse(json);
      if (!parsed.success) return fail(UNEXPECTED_RESPONSE_MESSAGE, "rejected");

      const saved = parsed.data.data;
      recordRef.current = saved;
      setRecord(saved);
      setSaveProblem(null);
      if (isManual) setFeedbackSuccess("Rascunho do prontuário salvo com sucesso.");
      return "saved";
    } catch {
      return fail("Erro de comunicação ao salvar o rascunho do prontuário.", "retry");
    } finally {
      setIsSaving(false);
    }
  }

  function saveDraft(trigger: SaveTrigger, force = false): Promise<boolean> {
    return autosaveRef.current?.save(trigger, force) ?? Promise.resolve(false);
  }

  /** Keeps the on-screen SOAP text: it stays dirty against the converted draft and is saved next. */
  function handleFormConverted(converted: ClinicalRecordDto, preservedText: string | null): void {
    recordRef.current = converted;
    store.updateField("objective", (current) => appendObjectiveLine(current, preservedText ?? ""));
    setRecord(converted);
    store.setField("specialtyPayload", converted.specialtyPayload);
    autosaveRef.current?.resetBaseline(serializeDraft(draftFromRecord(converted)));
    setFormMismatch(null);
    showFeedback(null, `Formulário convertido para ${MEDICAL_FORM_KEY_LABELS[formKey]}.`);
  }

  /** Saves the draft for a signature; `null` (with the reason shown) when it cannot be signed as is. */
  async function saveForSignature(): Promise<ClinicalRecordDto | null> {
    showFeedback(null, null);
    const isSaved = await saveDraft("manual", true);
    const target = recordRef.current;
    if (!isSaved || target === null) {
      setFeedbackError((previous) => `${previous ?? "Não foi possível salvar o rascunho."} O prontuário não foi assinado.`);
      return null;
    }
    if (autosaveRef.current?.isDirtyNow() ?? false) {
      showFeedback("O texto mudou durante o salvamento. Revise e assine novamente.", null);
      return null;
    }
    return target;
  }

  const closeEncounter = useCloseEncounter({
    encounterId: encounter.id,
    patientId: encounter.patient.id,
    specialtyFollowUpDays: encounter.specialty.defaultFollowUpDays,
    encounterVersion,
    saveForSignature,
    draftFollowUpDays: () => draftFollowUpDays(store.getSnapshot()),
    uneditedCopiedSections: () => uneditedCopiedSections(store.getSnapshot()),
    onError: (message) => showFeedback(message, null),
    onClosed: (result, callNext) => {
      if (callNext) {
        const called = result.nextCalled;
        router.push(called === null ? "/atendimento" : `/atendimento?chamado=${encodeURIComponent(called.encounterId)}`);
        return;
      }
      setEncounterStatus(result.encounter.status);
      setEncounterVersion(result.encounter.version);
      void loadCurrentRecord();
      showFeedback(null, "Prontuário assinado e atendimento finalizado com sucesso.");
      router.refresh();
    },
  });

  async function handleConfirmSign(): Promise<void> {
    setIsSigning(true);
    try {
      const target = await saveForSignature();
      if (target === null) {
        setShowSignConfirmModal(false);
        return;
      }

      const response = await apiFetch(`/api/v1/clinical-records/${target.id}/sign`, {
        method: "POST",
        credentials: "same-origin",
      });
      const json: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        showFeedback(extractApiErrorMessage(json, "Não foi possível assinar o prontuário."), null);
        setShowSignConfirmModal(false);
        return;
      }

      const parsed = clinicalRecordResponseSchema.safeParse(json);
      setShowSignConfirmModal(false);
      if (!parsed.success) {
        setFeedbackError(UNEXPECTED_RESPONSE_MESSAGE);
        return;
      }
      hydrateFromRecord(parsed.data.data);
      setFeedbackSuccess(
        "Prontuário assinado com sucesso. Alterações futuras podem ser registradas como adendo.",
      );
    } catch {
      showFeedback("Erro de comunicação ao assinar o prontuário.", null);
      setShowSignConfirmModal(false);
    } finally {
      setIsSigning(false);
    }
  }

  async function handleTransitionEncounter(targetStatus: EncounterStatus): Promise<void> {
    setIsTransitioning(true);
    showFeedback(null, null);

    try {
      // Finishing requires a signed prontuário, which can no longer hold unsaved edits.
      const response = await apiFetch(`/api/v1/encounters/${encounter.id}/transition`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetStatus, version: encounterVersion }),
      });

      const json: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setFeedbackError(
          extractApiErrorMessage(json, "Não foi possível atualizar o status do atendimento."),
        );
        return;
      }

      const parsed = encounterTransitionResponseSchema.safeParse(json);
      if (!parsed.success) {
        setFeedbackError(UNEXPECTED_RESPONSE_MESSAGE);
        return;
      }
      setEncounterStatus(parsed.data.data.status);
      setEncounterVersion(parsed.data.data.version);

      if (targetStatus === "FINISHED") {
        setFeedbackSuccess("Atendimento finalizado com sucesso.");
        router.refresh();
      } else {
        setFeedbackSuccess("Atendimento iniciado.");
      }
    } catch {
      setFeedbackError("Erro de comunicação ao atualizar o status do atendimento.");
    } finally {
      setIsTransitioning(false);
    }
  }

  const handleInsertExamToSoap = useCallback(
    (formattedText: string): void => {
      store.updateField("objective", (previous) => appendObjectiveLine(previous, formattedText));
      showFeedback(null, "Resultado de exame inserido no campo Objetivo (SOAP).");
    },
    [store, showFeedback],
  );

  const handleReferralSent = useCallback(
    (message: string): void => {
      showFeedback(null, message);
    },
    [showFeedback],
  );

  return (
    <div className="space-y-4">
      <EncounterHeader
        encounter={encounter}
        encounterStatus={encounterStatus}
        isSigned={isSigned}
        summaryRefreshKey={summaryRefreshKey}
      >
        <ScheduleReturnButton
          onClick={() => {
            openQuickReturnSchedule(
              proposedFollowUpDays(draftFollowUpDays(store.getSnapshot()), encounter.specialty.defaultFollowUpDays),
              encounter.specialty.id,
            );
          }}
        />
        <ReferralPopover
          patientId={encounter.patient.id}
          encounterId={encounter.id}
          specialtyId={encounter.specialty.id}
          onScheduleReturn={openQuickReturnSchedule}
          onSent={handleReferralSent}
        />
        <DraftAutosave
          ref={autosaveRef}
          store={store}
          enabled={canEditDraft}
          paused={isSigning || showSignConfirmModal || closeEncounter.isClosing || closeEncounter.isDialogOpen}
          isSaving={isSaving}
          problem={saveProblem}
          showStatus={canEditDraft}
          persist={persistDraft}
        />
        <EncounterActions
          encounterStatus={encounterStatus}
          isSigned={isSigned}
          canEditDraft={canEditDraft}
          isSaving={isSaving}
          isSigning={isSigning || closeEncounter.isClosing}
          isTransitioning={isTransitioning}
          onSave={() => {
            void saveDraft("manual", true);
          }}
          onSign={() => {
            setShowSignConfirmModal(true);
          }}
          onClose={(callNext) => {
            void closeEncounter.request(callNext);
          }}
          onStart={() => {
            void handleTransitionEncounter("IN_PROGRESS");
          }}
          onFinish={() => {
            void handleTransitionEncounter("FINISHED");
          }}
        />
      </EncounterHeader>

      {/* Always mounted, so screen readers announce each new message. */}
      <div aria-live="polite" className="space-y-4 empty:hidden">
        {feedbackError !== null && (
          <FeedbackMessage tone="error" message={feedbackError} onClose={() => setFeedbackError(null)} />
        )}
        {feedbackSuccess !== null && (
          <FeedbackMessage tone="success" message={feedbackSuccess} onClose={() => setFeedbackSuccess(null)} />
        )}
      </div>

      {formMismatch !== null && record !== null && !isSigned && (
        <FormMismatchNotice recordId={record.id} formKey={formKey} message={formMismatch} onConverted={handleFormConverted} />
      )}

      <div className="hidden justify-end lg:flex">
        <button
          type="button"
          aria-controls={CONTEXT_SIDEBAR_ID}
          aria-expanded={!isSidebarCollapsed}
          onClick={() => {
            setSidebarCollapsed(!isSidebarCollapsed);
          }}
          className={`${HEADER_ACTION_CLASS} border border-[#C3E7EC] bg-white text-[#263547] hover:bg-[#E6F6F8]`}
        >
          {isSidebarCollapsed ? "Mostrar painel" : "Recolher painel"}
        </button>
      </div>

      {/* From `lg` (tablet landscape) up: form 8/12 beside the sidebar; below it, the sidebar goes under. */}
      <div className="grid items-start gap-4 lg:grid-cols-12">
        <div
          className={`min-w-0 space-y-4 ${isSidebarCollapsed ? "lg:col-span-12" : "lg:col-span-8"}`}
        >
          {isSigned && record !== null && <SignedRecordBanner record={record} />}

          {isLoadingRecord ? (
            <div className="rounded-2xl border border-[#C3E7EC] bg-white p-8 text-center text-sm text-[#263547]/70">
              Carregando prontuário do atendimento...
            </div>
          ) : recordLoadError !== null ? (
            <div
              role="alert"
              className="rounded-2xl border border-red-300 bg-red-50 p-8 text-center text-sm text-red-900"
            >
              <p className="font-bold">O prontuário não foi carregado</p>
              <p className="mt-1">{recordLoadError}</p>
              <p className="mt-1 text-xs">
                A edição está bloqueada para não sobrescrever um registro existente.
              </p>
              <button
                type="button"
                onClick={() => {
                  void loadCurrentRecord();
                }}
                className="mt-3 min-h-10 rounded-xl bg-[#263547] px-4 py-2 text-sm font-semibold text-white hover:bg-[#1B2735]"
              >
                Tentar novamente
              </button>
            </div>
          ) : (
            <>
              <SoapEditor
                store={store}
                encounterId={encounter.id}
                patientBirthDate={encounter.patient.birthDate}
                isSigned={isSigned}
                draftUpdatedAt={record !== null && !isSigned ? record.updatedAt : null}
                onPromoteCode={promoteCode}
                copySource={copySource}
              />
              <SpecialtyCopyForwardStrip store={store} formKey={formKey} source={copySource} disabled={isSigned} />
              <SpecialtySection
                store={store}
                patientId={encounter.patient.id}
                encounterId={encounter.id}
                clinicalRecordId={record?.id ?? null}
                disabled={isSigned}
              />
              {isSigned && record !== null && (
                <AddendumSection record={record} onFeedback={showFeedback} onAdded={loadCurrentRecord} />
              )}
            </>
          )}
        </div>

        <ContextSidebar
          ref={sidebarRef}
          id={CONTEXT_SIDEBAR_ID}
          store={store}
          patientId={encounter.patient.id}
          encounterId={encounter.id}
          clinicalRecordId={record?.id ?? null}
          collapsed={isSidebarCollapsed}
          canInsertToSoap={canEditDraft}
          onInsertToSoap={handleInsertExamToSoap}
        />
      </div>

      {showSignConfirmModal && (
        <SignConfirmModal
          isSigning={isSigning}
          uneditedCopiedSections={uneditedCopiedSections(store.getSnapshot())}
          onCancel={() => setShowSignConfirmModal(false)}
          onConfirm={() => void handleConfirmSign()}
        />
      )}
      {closeEncounter.dialog}
      <QuickScheduleModal
        open={showQuickScheduleModal}
        onClose={() => setShowQuickScheduleModal(false)}
        patientId={encounter.patient.id}
        patientName={encounter.patient.socialName ?? encounter.patient.fullName}
        defaultDate={quickScheduleDefaultDate}
        defaultProfessionalId={encounter.professionalId}
        defaultSpecialtyId={quickScheduleDefaultSpecialtyId}
        title="Agendar Retorno"
        onScheduled={(result) => {
          showFeedback(
            null,
            `Retorno agendado para ${formatShortDatePtBr(result.date)} às ${result.startLabel} com ${result.professionalName}.`,
          );
        }}
      />
    </div>
  );
}
