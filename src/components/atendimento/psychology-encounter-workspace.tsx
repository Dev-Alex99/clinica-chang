"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";
import { z } from "zod";
import type { EncounterStatus } from "@/db/schema/enums";
import {
  addDaysToIsoDate,
  formatShortDatePtBr,
  getTodayBahiaDateString,
  QuickScheduleModal,
} from "@/components/shared/quick-schedule-modal";
import { apiFetch } from "@/lib/client/api-fetch";
import { missingFieldsToSignMessage } from "@/lib/psychology/psychology-sign-rules";
import { outcomeForStatus, useDraftAutosave } from "@/lib/client/use-draft-autosave";
import type { PersistOutcome, SaveTrigger } from "@/lib/client/use-draft-autosave";
import { PsychologyAddendumsSection } from "./psychology/addendums-section";
import {
  carriableFocus,
  loadCarryOver,
  prependFocus,
  PsychologyCarryOverCard,
} from "./psychology/carry-over-card";
import { PsychologyDeclarationPanel } from "./psychology/declaration-panel";
import { PsychologySessionForm } from "./psychology/session-form";
import { PsychologySessionHistory } from "./psychology/session-history";
import { fillEmptyFields, PsychologySessionTemplates } from "./psychology/session-templates";
import { PsychologyWorkspaceHeader } from "./psychology/workspace-header";
import { WorkspaceFeedback, WorkspaceLoadError } from "./psychology/workspace-notices";
import {
  buildEmptyForm,
  extractApiErrorMessage,
  nextSessionNumber,
  parseOptionalSessionNumber,
  populateFormFromRecord,
  psychologyRecordsListResponseSchema,
  singleAddendumResponseSchema,
  singlePsychologyRecordResponseSchema,
  transitionResponseSchema,
} from "./psychology/workspace-model";
import type {
  FeedbackBanner,
  PsychologyCarryOverDto,
  PsychologyRecordDto,
  PsychologyWorkspaceActor,
  PsychologyWorkspaceEncounter,
  PsychologyWorkspacePatient,
  SessionFormState,
} from "./psychology/workspace-model";

export interface PsychologyEncounterWorkspaceProps {
  readonly actor: PsychologyWorkspaceActor;
  readonly encounter: PsychologyWorkspaceEncounter;
  readonly patient: PsychologyWorkspacePatient;
}

/** Confidential psychology session of one encounter, for the CRP psychologist it is assigned to. */
export function PsychologyEncounterWorkspace({
  actor,
  encounter: initialEncounter,
  patient,
}: PsychologyEncounterWorkspaceProps) {
  const [encounterStatus, setEncounterStatus] = useState<EncounterStatus>(initialEncounter.status);
  const [encounterVersion, setEncounterVersion] = useState<number>(initialEncounter.version);
  const [isTransitioning, setIsTransitioning] = useState(false);

  const [records, setRecords] = useState<readonly PsychologyRecordDto[]>([]);
  const [carryOver, setCarryOver] = useState<PsychologyCarryOverDto | null>(null);
  const [isLoadingData, setIsLoadingData] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [form, setForm] = useState<SessionFormState>(() => buildEmptyForm(1));
  const [isSummaryExpanded, setIsSummaryExpanded] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isSigning, setIsSigning] = useState(false);
  const [showSignConfirm, setShowSignConfirm] = useState(false);
  const [finishAfterSign, setFinishAfterSign] = useState(false);
  const [feedback, setFeedback] = useState<FeedbackBanner | null>(null);

  const [addendumContent, setAddendumContent] = useState("");
  const [addendumReason, setAddendumReason] = useState("");
  const [isSubmittingAddendum, setIsSubmittingAddendum] = useState(false);

  const [showQuickScheduleModal, setShowQuickScheduleModal] = useState(false);

  const currentRecord = useMemo(
    () => records.find((item) => item.encounterId === initialEncounter.id) ?? null,
    [records, initialEncounter.id],
  );

  const previousRecords = useMemo(
    () => records.filter((item) => item.encounterId !== initialEncounter.id),
    [records, initialEncounter.id],
  );

  const isSigned = currentRecord?.status === "SIGNED";
  const patientDisplayName = patient.socialName ?? patient.fullName;

  const [saveProblem, setSaveProblem] = useState<string | null>(null);
  const currentRecordRef = useRef(currentRecord);
  currentRecordRef.current = currentRecord;

  const [editorId] = useState(() => crypto.randomUUID());
  const autosave = useDraftAutosave({
    snapshot: JSON.stringify(form),
    enabled: !isLoadingData && loadError === null && !isSigned,
    paused: isSigning || showSignConfirm,
    canAutosave: parseOptionalSessionNumber(form.sessionNumber) !== "INVALID",
    hasOtherUnsavedText: addendumReason.trim().length > 0 || addendumContent.trim().length > 0,
    persist: persistDraft,
  });
  const { resetBaseline } = autosave;

  const loadWorkspaceData = useCallback(async () => {
    setIsLoadingData(true);
    setLoadError(null);

    try {
      const recordsRes = await apiFetch(`/api/v1/patients/${patient.id}/psychology-records`, {
        method: "GET",
        credentials: "same-origin",
        cache: "no-store",
      });

      const recordsJson: unknown = await recordsRes.json().catch(() => null);
      if (!recordsRes.ok) {
        throw new Error(
          extractApiErrorMessage(
            recordsJson,
            "Não foi possível carregar o prontuário psicológico sigiloso.",
          ),
        );
      }

      const parsedRecords = psychologyRecordsListResponseSchema.parse(recordsJson);
      setRecords(parsedRecords.data);

      const matchingRecord =
        parsedRecords.data.find((item) => item.encounterId === initialEncounter.id) ?? null;

      if (matchingRecord !== null) {
        const loadedForm = populateFormFromRecord(matchingRecord);
        setForm(loadedForm);
        resetBaseline(JSON.stringify(loadedForm));
        setIsSummaryExpanded((matchingRecord.multidisciplinarySummary ?? "").trim().length > 0);
      } else {
        const emptyForm = buildEmptyForm(nextSessionNumber(parsedRecords.data));
        setForm(emptyForm);
        resetBaseline(JSON.stringify(emptyForm));
        setIsSummaryExpanded(false);
      }

      setCarryOver(
        matchingRecord?.status === "SIGNED" ? null : await loadCarryOver(initialEncounter.id),
      );
    } catch (error: unknown) {
      setLoadError(
        error instanceof Error && !(error instanceof z.ZodError) && !(error instanceof TypeError)
          ? error.message
          : "Erro ao carregar os dados sigilosos do atendimento.",
      );
    } finally {
      setIsLoadingData(false);
    }
  }, [initialEncounter.id, patient.id, resetBaseline]);

  useEffect(() => {
    void loadWorkspaceData();
  }, [loadWorkspaceData]);

  /** Saves the on-screen draft. Never replaces local fields: the user may still be typing. */
  async function persistDraft(trigger: SaveTrigger): Promise<PersistOutcome> {
    const isManual = trigger === "manual";
    const current = currentRecordRef.current;
    // A manual save reports its problem in the banner only; autosave in the header only.
    const fail = (message: string, outcome: PersistOutcome): PersistOutcome => {
      setSaveProblem(isManual ? null : message);
      if (isManual) {
        setFeedback({ kind: "error", message });
      }
      return outcome;
    };
    if (isManual) {
      setFeedback(null);
    }

    const parsedSessionNumber = parseOptionalSessionNumber(form.sessionNumber);
    if (parsedSessionNumber === "INVALID") {
      return fail("Número da sessão deve ser um inteiro entre 1 e 10000.", "rejected");
    }

    const contentPayload = {
      schemaVersion: 1 as const,
      sessionNumber: parsedSessionNumber,
      demandOrComplaint: form.demandOrComplaint.trim(),
      sessionEvolution: form.sessionEvolution.trim(),
      therapeuticPlan: form.therapeuticPlan.trim().length > 0 ? form.therapeuticPlan.trim() : null,
      interventions: form.interventions.trim().length > 0 ? form.interventions.trim() : null,
      riskAssessment: form.riskAssessment.trim().length > 0 ? form.riskAssessment.trim() : null,
      nextSessionFocus:
        form.nextSessionFocus.trim().length > 0 ? form.nextSessionFocus.trim() : null,
    };

    const summaryValue =
      form.multidisciplinarySummary.trim().length > 0 ? form.multidisciplinarySummary.trim() : null;

    setIsSaving(true);
    try {
      const response =
        current === null
          ? await apiFetch(`/api/v1/patients/${patient.id}/psychology-records`, {
              method: "POST",
              credentials: "same-origin",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                encounterId: initialEncounter.id,
                sessionNumber: parsedSessionNumber,
                content: contentPayload,
                multidisciplinarySummary: summaryValue,
              }),
            })
          : await apiFetch(`/api/v1/psychology-records/${current.id}`, {
              method: "PATCH",
              credentials: "same-origin",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                expectedUpdatedAt: current.updatedAt,
                editorId,
                sessionNumber: parsedSessionNumber,
                content: contentPayload,
                multidisciplinarySummary: summaryValue,
              }),
            });

      const responseJson: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        return fail(
          extractApiErrorMessage(responseJson, "Não foi possível salvar o rascunho psicológico."),
          outcomeForStatus(response.status),
        );
      }

      const parsed = singlePsychologyRecordResponseSchema.parse(responseJson);
      currentRecordRef.current = parsed.data;
      setRecords((prev) => {
        const exists = prev.some((item) => item.id === parsed.data.id);
        if (exists) {
          return prev.map((item) => (item.id === parsed.data.id ? parsed.data : item));
        }
        return [parsed.data, ...prev];
      });
      setSaveProblem(null);
      if (isManual) {
        setFeedback({ kind: "success", message: "Rascunho salvo com sucesso." });
      }
      return "saved";
    } catch {
      return fail("Erro de comunicação ao salvar o rascunho psicológico.", "retry");
    } finally {
      setIsSaving(false);
    }
  }

  async function handleSaveDraft(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (isSigned || isSaving || isSigning) {
      return;
    }
    await autosave.save("manual", true);
  }

  /** Resolves `true` once the record is signed. */
  async function handleConfirmSign(): Promise<boolean> {
    if (isSigned || isSigning || isSaving) {
      return false;
    }

    const missingMessage = missingFieldsToSignMessage(form);
    if (missingMessage !== null) {
      setShowSignConfirm(false);
      setFeedback({ kind: "error", message: missingMessage });
      return false;
    }
    setIsSigning(true);
    setFeedback(null);

    try {
      const isSaved = await autosave.save("manual", true);
      const saved = currentRecordRef.current;
      if (!isSaved || saved === null) {
        setShowSignConfirm(false);
        return false;
      }
      if (autosave.isDirtyNow()) {
        setShowSignConfirm(false);
        setFeedback({
          kind: "error",
          message: "O texto mudou durante o salvamento. Revise e assine novamente.",
        });
        return false;
      }

      const response = await apiFetch(`/api/v1/psychology-records/${saved.id}/sign`, {
        method: "POST",
        credentials: "same-origin",
      });
      const responseJson: unknown = await response.json();

      if (!response.ok) {
        setFeedback({
          kind: "error",
          message: extractApiErrorMessage(
            responseJson,
            "Não foi possível assinar o registro psicológico.",
          ),
        });
        return false;
      }

      const parsed = singlePsychologyRecordResponseSchema.parse(responseJson);
      currentRecordRef.current = parsed.data;
      setRecords((prev) => prev.map((item) => (item.id === parsed.data.id ? parsed.data : item)));
      const signedForm = populateFormFromRecord(parsed.data);
      setForm(signedForm);
      resetBaseline(JSON.stringify(signedForm));
      setShowSignConfirm(false);
      setFeedback({
        kind: "success",
        message:
          "Registro psicológico assinado com sucesso. Alterações futuras podem ser registradas como adendo.",
      });
      return true;
    } catch {
      setFeedback({
        kind: "error",
        message: "Erro de comunicação ao assinar o registro psicológico.",
      });
      return false;
    } finally {
      setIsSigning(false);
    }
  }

  /** "Assinar e finalizar" finishes only after the signature succeeded. */
  async function handleConfirmSignBar(finish: boolean): Promise<void> {
    if ((await handleConfirmSign()) && finish) {
      await handleTransitionEncounter("FINISHED");
    }
  }

  async function handleAddAddendum(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (currentRecord === null || currentRecord.status !== "SIGNED" || isSubmittingAddendum) {
      return;
    }

    const trimmedContent = addendumContent.trim();
    if (trimmedContent.length === 0) {
      setFeedback({
        kind: "error",
        message: "Informe o conteúdo do adendo sigiloso antes de registrar.",
      });
      return;
    }

    setIsSubmittingAddendum(true);
    setFeedback(null);

    try {
      const response = await apiFetch(`/api/v1/psychology-records/${currentRecord.id}/addendums`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          content: trimmedContent,
          reason: addendumReason.trim().length > 0 ? addendumReason.trim() : null,
        }),
      });
      const responseJson: unknown = await response.json();

      if (!response.ok) {
        setFeedback({
          kind: "error",
          message: extractApiErrorMessage(
            responseJson,
            "Não foi possível registrar o adendo sigiloso.",
          ),
        });
        return;
      }

      const parsed = singleAddendumResponseSchema.parse(responseJson);
      setRecords((prev) =>
        prev.map((item) =>
          item.id === currentRecord.id
            ? { ...item, addendums: [...item.addendums, parsed.data] }
            : item,
        ),
      );
      setAddendumContent("");
      setAddendumReason("");
      setFeedback({
        kind: "success",
        message: "Adendo registrado com sucesso.",
      });
    } catch {
      setFeedback({
        kind: "error",
        message: "Erro de comunicação ao registrar o adendo sigiloso.",
      });
    } finally {
      setIsSubmittingAddendum(false);
    }
  }

  async function handleTransitionEncounter(
    targetStatus: "IN_PROGRESS" | "FINISHED",
  ): Promise<void> {
    if (isTransitioning) {
      return;
    }

    setIsTransitioning(true);
    setFeedback(null);

    try {
      // Finishing requires a signed record, which can no longer hold unsaved edits.
      const response = await apiFetch(`/api/v1/encounters/${initialEncounter.id}/transition`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          targetStatus,
          version: encounterVersion,
        }),
      });

      const responseJson: unknown = await response.json();
      if (!response.ok) {
        setFeedback({
          kind: "error",
          message: extractApiErrorMessage(
            responseJson,
            "Não foi possível atualizar o status do atendimento.",
          ),
        });
        return;
      }

      const parsed = transitionResponseSchema.parse(responseJson);
      setEncounterStatus(parsed.data.status);
      setEncounterVersion(parsed.data.version);
      setFeedback({
        kind: "success",
        message:
          targetStatus === "FINISHED"
            ? "Atendimento finalizado com sucesso."
            : "Atendimento iniciado com sucesso.",
      });
    } catch {
      setFeedback({
        kind: "error",
        message: "Erro de comunicação ao atualizar o status do atendimento.",
      });
    } finally {
      setIsTransitioning(false);
    }
  }

  const focusToCarry = carriableFocus(carryOver);

  return (
    <div className="space-y-4">
      <PsychologyWorkspaceHeader
        actor={actor}
        encounter={initialEncounter}
        patient={patient}
        encounterStatus={encounterStatus}
        isSigned={isSigned}
        hasLoadError={loadError !== null}
        isLoadingData={isLoadingData}
        isSaving={isSaving}
        isSigning={isSigning}
        isTransitioning={isTransitioning}
        draftStatus={{
          isDirty: autosave.isDirty,
          lastSavedAt: autosave.lastSavedAt,
          problem: autosave.hasAutosaveFailed ? saveProblem : null,
        }}
        showSignConfirm={showSignConfirm}
        finishAfterSign={finishAfterSign}
        onSchedule={() => {
          setFeedback(null);
          setShowQuickScheduleModal(true);
        }}
        onSaveDraft={() => {
          if (!isSigned && !isSaving && !isSigning) {
            void autosave.save("manual", true);
          }
        }}
        onRequestSign={(finish) => {
          setFeedback(null);
          setFinishAfterSign(finish);
          setShowSignConfirm(true);
        }}
        onCancelSign={() => setShowSignConfirm(false)}
        onConfirmSign={(finish) => void handleConfirmSignBar(finish)}
        onStartEncounter={() => void handleTransitionEncounter("IN_PROGRESS")}
        onFinishEncounter={() => void handleTransitionEncounter("FINISHED")}
      />

      {feedback !== null && <WorkspaceFeedback feedback={feedback} />}
      {loadError !== null && (
        <WorkspaceLoadError
          message={loadError}
          onRetry={() => {
            void loadWorkspaceData();
          }}
        />
      )}

      {/* Main 2-column Workspace */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Left Column: Session Editor + Addendums */}
        <div className="space-y-4 lg:col-span-8">
          <PsychologySessionForm
            form={form}
            onFieldChange={(field, value) => setForm((prev) => ({ ...prev, [field]: value }))}
            currentRecord={currentRecord}
            isLoadingData={isLoadingData}
            hasLoadError={loadError !== null}
            isSigned={isSigned}
            isReadOnly={isSigned || isSigning}
            isSummaryExpanded={isSummaryExpanded}
            onToggleSummary={() => setIsSummaryExpanded((prev) => !prev)}
            onSubmit={(event) => {
              void handleSaveDraft(event);
            }}
          >
            {!isSigned && (
              <>
                {focusToCarry !== null && (
                  <PsychologyCarryOverCard
                    carryOver={focusToCarry}
                    disabled={isSigning}
                    onUse={(focus) =>
                      setForm((prev) => ({
                        ...prev,
                        sessionEvolution: prependFocus(focus, prev.sessionEvolution),
                      }))
                    }
                  />
                )}
                <PsychologySessionTemplates
                  form={form}
                  disabled={isSigning}
                  onApply={(fields) => setForm((prev) => fillEmptyFields(prev, fields))}
                />
              </>
            )}
          </PsychologySessionForm>

          {isSigned && currentRecord !== null && (
            <PsychologyAddendumsSection
              addendums={currentRecord.addendums}
              addendumReason={addendumReason}
              addendumContent={addendumContent}
              isSubmitting={isSubmittingAddendum}
              onReasonChange={setAddendumReason}
              onContentChange={setAddendumContent}
              onSubmit={(event) => {
                void handleAddAddendum(event);
              }}
            />
          )}
        </div>

        {/* Right Column: Declaração Psicológica (PDF) + Previous Sessions */}
        <div className="space-y-4 lg:col-span-4">
          <PsychologyDeclarationPanel
            encounterId={initialEncounter.id}
            patientId={patient.id}
            patientDisplayName={patientDisplayName}
          />
          <PsychologySessionHistory
            previousRecords={previousRecords}
            isLoadingData={isLoadingData}
          />
        </div>
      </div>
      <QuickScheduleModal
        open={showQuickScheduleModal}
        onClose={() => setShowQuickScheduleModal(false)}
        patientId={patient.id}
        patientName={patientDisplayName}
        defaultDate={addDaysToIsoDate(getTodayBahiaDateString(), 7)}
        defaultProfessionalId={initialEncounter.professionalId}
        defaultSpecialtyId={initialEncounter.specialtyId}
        title="Agendar retorno (sessão)"
        onScheduled={(result) => {
          setFeedback({
            kind: "success",
            message: `Retorno agendado para ${formatShortDatePtBr(result.date)} às ${result.startLabel} com ${result.professionalName}.`,
          });
        }}
      />
    </div>
  );
}
