"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import type { EncounterStatus } from "@/db/schema/enums";
import type { SpecialtyPayload } from "@/lib/clinical/clinical-schemas";
import { AllergiesBanner } from "./clinical/allergies-banner";
import { CodeAutocomplete } from "./clinical/code-autocomplete";
import { ConditionsStrip } from "./clinical/conditions-strip";
import { DocumentsPanel } from "./clinical/documents-panel";
import { ExamsPanel } from "./clinical/exams-panel";
import { HistoryPanel } from "./clinical/history-panel";
import { MedicationsStrip } from "./clinical/medications-strip";
import { SpecialtyForms } from "./clinical/specialty-forms";
import { VoiceDictationButton } from "./clinical/voice-dictation-button";
import { DraftStatus } from "./draft-status";
import { ModalDialog } from "@/components/shared/modal-dialog";
import { apiFetch } from "@/lib/client/api-fetch";
import { outcomeForStatus, useDraftAutosave } from "@/lib/client/use-draft-autosave";
import type { PersistOutcome, SaveTrigger } from "@/lib/client/use-draft-autosave";
import {
  addDaysToIsoDate,
  formatShortDatePtBr,
  getTodayBahiaDateString,
  QuickScheduleModal,
} from "@/components/shared/quick-schedule-modal";
import {
  calculateAgeYears,
  createDefaultSpecialtyPayload,
  extractApiErrorMessage,
  formatBirthDatePtBr,
  formatCpf,
  formatDateTimeBahia,
  inferSpecialtyKey,
} from "./clinical/types";
import type { ClinicalRecordDto, EncounterWorkspaceData } from "./clinical/types";

interface ClinicalEncounterWorkspaceProps {
  readonly encounter: EncounterWorkspaceData;
}

type ContextSidebarTab = "history" | "exams" | "documents";
type ReferralPopoverMode = "INTERNAL_REFERRAL" | "RETURN_SUGGESTION";

interface CatalogSpecialtyOption {
  readonly id: string;
  readonly code: string;
  readonly namePt: string;
}

interface SoapDraft {
  readonly subjective: string;
  readonly objective: string;
  readonly assessment: string;
  readonly plan: string;
  readonly primaryCid10Code: string | null;
  readonly secondaryCid10Codes: readonly string[];
  readonly ciap2Codes: readonly string[];
  readonly specialtyPayload: SpecialtyPayload;
}

function draftFromRecord(record: ClinicalRecordDto): SoapDraft {
  return {
    subjective: record.subjective ?? "",
    objective: record.objective ?? "",
    assessment: record.assessment ?? "",
    plan: record.plan ?? "",
    primaryCid10Code: record.primaryCid10Code,
    secondaryCid10Codes: record.secondaryCid10Codes,
    ciap2Codes: record.ciap2Codes,
    specialtyPayload: record.specialtyPayload,
  };
}

/** Key order must match `draftFromRecord` so equal content serializes identically. */
function serializeDraft(draft: SoapDraft): string {
  return JSON.stringify(draft);
}

const RETURN_DAY_PRESETS: readonly number[] = [15, 30, 60];

function appendDictatedText(current: string, chunk: string): string {
  const cleanChunk = chunk.trim();
  if (cleanChunk.length === 0) {
    return current;
  }
  if (current.trim().length === 0) {
    return cleanChunk;
  }
  return /\s$/.test(current) ? `${current}${cleanChunk}` : `${current} ${cleanChunk}`;
}

function appendObjectiveLine(current: string, line: string): string {
  const cleanLine = line.trim();
  if (cleanLine.length === 0) {
    return current;
  }
  if (current.trim().length === 0) {
    return cleanLine;
  }
  return current.endsWith("\n") ? `${current}${cleanLine}` : `${current}\n${cleanLine}`;
}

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

export function ClinicalEncounterWorkspace({ encounter }: ClinicalEncounterWorkspaceProps) {
  const router = useRouter();

  const [encounterStatus, setEncounterStatus] = useState<EncounterStatus>(encounter.status);
  const [encounterVersion, setEncounterVersion] = useState<number>(encounter.version);
  const [isTransitioning, setIsTransitioning] = useState(false);

  const [sidebarTab, setSidebarTab] = useState<ContextSidebarTab>("history");
  const [documentsCount, setDocumentsCount] = useState<number | null>(null);
  const [examsCount, setExamsCount] = useState<number | null>(null);
  const [examRefreshKey, setExamRefreshKey] = useState(0);
  const [historyCount, setHistoryCount] = useState<number | null>(null);

  const handleDocumentsCountChange = useCallback((nextCount: number): void => {
    setDocumentsCount((prevCount) => {
      if (prevCount !== null && prevCount !== nextCount) {
        setExamRefreshKey((prev) => prev + 1);
      }
      return nextCount;
    });
  }, []);

  const [record, setRecord] = useState<ClinicalRecordDto | null>(null);
  const [isLoadingRecord, setIsLoadingRecord] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [isSigning, setIsSigning] = useState(false);
  const [showSignConfirmModal, setShowSignConfirmModal] = useState(false);

  const [feedbackError, setFeedbackError] = useState<string | null>(null);
  const [feedbackSuccess, setFeedbackSuccess] = useState<string | null>(null);

  // SOAP form state
  const [subjective, setSubjective] = useState("");
  const [objective, setObjective] = useState("");
  const [assessment, setAssessment] = useState("");
  const [plan, setPlan] = useState("");
  const [primaryCid10Code, setPrimaryCid10Code] = useState<string | null>(null);
  const [secondaryCid10Codes, setSecondaryCid10Codes] = useState<readonly string[]>([]);
  const [ciap2Codes, setCiap2Codes] = useState<readonly string[]>([]);
  const [specialtyPayload, setSpecialtyPayload] = useState<SpecialtyPayload>(() =>
    createDefaultSpecialtyPayload(
      inferSpecialtyKey(encounter.specialty.code, encounter.specialty.namePt),
    ),
  );

  const [recordLoadError, setRecordLoadError] = useState<string | null>(null);
  const [saveProblem, setSaveProblem] = useState<string | null>(null);
  const recordRef = useRef<ClinicalRecordDto | null>(record);
  recordRef.current = record;
  const hasLoadedRecordRef = useRef(false);

  // Addendum form state
  const [addendumReason, setAddendumReason] = useState("");
  const [addendumContent, setAddendumContent] = useState("");
  const [isSubmittingAddendum, setIsSubmittingAddendum] = useState(false);

  // Internal Referral / Return Suggestion popover state
  const [showReferralPopover, setShowReferralPopover] = useState(false);
  const [referralMode, setReferralMode] = useState<ReferralPopoverMode>("INTERNAL_REFERRAL");
  const [catalogSpecialties, setCatalogSpecialties] = useState<readonly CatalogSpecialtyOption[]>(
    [],
  );
  const [isLoadingCatalog, setIsLoadingCatalog] = useState(false);
  const [referralTargetSpecialtyId, setReferralTargetSpecialtyId] = useState("");
  const [returnDaysInput, setReturnDaysInput] = useState("30");
  const [referralNotes, setReferralNotes] = useState("");
  const [isSubmittingReferral, setIsSubmittingReferral] = useState(false);
  const [referralError, setReferralError] = useState<string | null>(null);
  const referralPopoverRef = useRef<HTMLDivElement | null>(null);

  // Direct Return Quick-Schedule Modal state
  const [showQuickScheduleModal, setShowQuickScheduleModal] = useState(false);
  const [quickScheduleDefaultDate, setQuickScheduleDefaultDate] = useState<string>(() =>
    addDaysToIsoDate(getTodayBahiaDateString(), 30),
  );
  const [quickScheduleDefaultSpecialtyId, setQuickScheduleDefaultSpecialtyId] = useState<string>(
    encounter.specialty.id,
  );

  function openQuickReturnSchedule(daysOffset: number, specialtyId?: string): void {
    const safeDays = Number.isInteger(daysOffset) && daysOffset >= 1 ? daysOffset : 30;
    setQuickScheduleDefaultDate(addDaysToIsoDate(getTodayBahiaDateString(), safeDays));
    setQuickScheduleDefaultSpecialtyId(
      specialtyId !== undefined && specialtyId.trim().length > 0
        ? specialtyId
        : encounter.specialty.id,
    );
    setShowReferralPopover(false);
    setShowQuickScheduleModal(true);
  }

  useEffect(() => {
    if (!showReferralPopover) {
      return;
    }

    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key === "Escape") {
        setShowReferralPopover(false);
      }
    }

    function handleClickOutside(event: MouseEvent): void {
      const target = event.target;
      if (
        referralPopoverRef.current !== null &&
        target instanceof Node &&
        !referralPopoverRef.current.contains(target)
      ) {
        setShowReferralPopover(false);
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("mousedown", handleClickOutside);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [showReferralPopover]);

  useEffect(() => {
    if (!showReferralPopover || catalogSpecialties.length > 0) {
      return;
    }

    let cancelled = false;
    async function loadCatalogSpecialties(): Promise<void> {
      setIsLoadingCatalog(true);
      try {
        const response = await apiFetch("/api/v1/clinic/catalog", {
          method: "GET",
          credentials: "same-origin",
          cache: "no-store",
        });
        if (!response.ok || cancelled) {
          return;
        }
        const json: unknown = await response.json().catch(() => null);
        if (
          !cancelled &&
          typeof json === "object" &&
          json !== null &&
          "data" in json &&
          typeof json.data === "object" &&
          json.data !== null &&
          "specialties" in json.data &&
          Array.isArray(json.data.specialties)
        ) {
          const parsed = json.data.specialties.filter(
            (item): item is CatalogSpecialtyOption =>
              typeof item === "object" &&
              item !== null &&
              "id" in item &&
              typeof item.id === "string" &&
              "code" in item &&
              typeof item.code === "string" &&
              "namePt" in item &&
              typeof item.namePt === "string",
          );
          setCatalogSpecialties(parsed);
        }
      } catch {
        // Non-blocking catalog load
      } finally {
        if (!cancelled) {
          setIsLoadingCatalog(false);
        }
      }
    }

    void loadCatalogSpecialties();
    return () => {
      cancelled = true;
    };
  }, [showReferralPopover, catalogSpecialties.length]);

  async function handleSubmitReferral(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setReferralError(null);

    if (referralMode === "INTERNAL_REFERRAL" && referralTargetSpecialtyId.trim().length === 0) {
      setReferralError("Selecione a especialidade de destino para o encaminhamento.");
      return;
    }

    let parsedSuggestedDays: number | null = null;
    if (referralMode === "RETURN_SUGGESTION") {
      const parsed = Number.parseInt(returnDaysInput.trim(), 10);
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 3650) {
        setReferralError("Informe um prazo de retorno válido entre 1 e 3650 dias.");
        return;
      }
      parsedSuggestedDays = parsed;
    }

    setIsSubmittingReferral(true);
    try {
      const targetSpecialtyId =
        referralMode === "INTERNAL_REFERRAL"
          ? referralTargetSpecialtyId
          : referralTargetSpecialtyId.trim().length > 0
            ? referralTargetSpecialtyId
            : encounter.specialty.id;

      const response = await apiFetch("/api/v1/referrals", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          patientId: encounter.patient.id,
          sourceEncounterId: encounter.id,
          kind: referralMode,
          urgency: referralMode === "INTERNAL_REFERRAL" ? "SAME_DAY" : "SCHEDULED",
          targetSpecialtyId,
          suggestedDays: parsedSuggestedDays,
          notes: referralNotes.trim().length > 0 ? referralNotes.trim() : null,
        }),
      });

      const json: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setReferralError(
          extractApiErrorMessage(json, "Não foi possível enviar a solicitação para a recepção."),
        );
        return;
      }

      setShowReferralPopover(false);
      setReferralNotes("");
      setReferralError(null);
      setFeedbackError(null);
      setFeedbackSuccess(
        referralMode === "INTERNAL_REFERRAL"
          ? "Encaminhamento interno para hoje enviado à recepção."
          : `Sugestão de retorno em ${parsedSuggestedDays ?? 30} dias enviada à recepção.`,
      );
    } catch {
      setReferralError("Erro de comunicação ao notificar a recepção.");
    } finally {
      setIsSubmittingReferral(false);
    }
  }

  const [editorId] = useState(() => crypto.randomUUID());
  const isSigned = record?.status === "SIGNED";

  const autosave = useDraftAutosave({
    snapshot: serializeDraft({
      subjective,
      objective,
      assessment,
      plan,
      primaryCid10Code,
      secondaryCid10Codes,
      ciap2Codes,
      specialtyPayload,
    }),
    enabled: !isLoadingRecord && recordLoadError === null && !isSigned,
    paused: isSigning || showSignConfirmModal,
    canAutosave: true,
    hasOtherUnsavedText: addendumReason.trim().length > 0 || addendumContent.trim().length > 0,
    persist: persistDraft,
  });
  const { resetBaseline } = autosave;

  const hydrateFromRecord = useCallback(
    (loaded: ClinicalRecordDto): void => {
      const draft = draftFromRecord(loaded);
      recordRef.current = loaded;
      setRecord(loaded);
      setSubjective(draft.subjective);
      setObjective(draft.objective);
      setAssessment(draft.assessment);
      setPlan(draft.plan);
      setPrimaryCid10Code(draft.primaryCid10Code);
      setSecondaryCid10Codes(draft.secondaryCid10Codes);
      setCiap2Codes(draft.ciap2Codes);
      setSpecialtyPayload(draft.specialtyPayload);
      resetBaseline(serializeDraft(draft));
    },
    [resetBaseline],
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
      if (
        !response.ok ||
        typeof json !== "object" ||
        json === null ||
        !("data" in json) ||
        !Array.isArray(json.data)
      ) {
        reportFailure(
          extractApiErrorMessage(json, "Não foi possível carregar o prontuário deste atendimento."),
        );
        return;
      }
      if (json.data.length > 0) {
        const first = json.data[0] as ClinicalRecordDto;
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

  function buildRecordPayloadBody() {
    return {
      subjective: subjective.trim().length > 0 ? subjective : null,
      objective: objective.trim().length > 0 ? objective : null,
      assessment: assessment.trim().length > 0 ? assessment : null,
      plan: plan.trim().length > 0 ? plan : null,
      primaryCid10Code,
      secondaryCid10Codes: [...secondaryCid10Codes],
      ciap2Codes: [...ciap2Codes],
      specialtyPayload,
      vitalSigns:
        specialtyPayload.specialty === "CLINICA_GERAL"
          ? (specialtyPayload.vitals ?? null)
          : null,
    };
  }

  /** Saves the on-screen draft. Never replaces local fields: the user may still be typing. */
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
      setFeedbackError(null);
      setFeedbackSuccess(null);
    }

    try {
      const bodyPayload = buildRecordPayloadBody();
      const url =
        current === null ? "/api/v1/clinical-records" : `/api/v1/clinical-records/${current.id}`;
      const requestBody =
        current === null
          ? {
              encounterId: encounter.id,
              patientId: encounter.patient.id,
              specialtyId: encounter.specialty.id,
              ...bodyPayload,
            }
          : { ...bodyPayload, expectedUpdatedAt: current.updatedAt, editorId };

      const response = await apiFetch(url, {
        method: current === null ? "POST" : "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(requestBody),
      });

      const json: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        return fail(
          extractApiErrorMessage(json, "Não foi possível salvar o rascunho."),
          outcomeForStatus(response.status),
        );
      }

      if (typeof json !== "object" || json === null || !("data" in json)) {
        return fail("Resposta inesperada ao salvar o rascunho.", "retry");
      }

      const saved = json.data as ClinicalRecordDto;
      recordRef.current = saved;
      setRecord(saved);
      setSaveProblem(null);
      if (isManual) {
        setFeedbackSuccess("Rascunho do prontuário salvo com sucesso.");
      }
      return "saved";
    } catch {
      return fail("Erro de comunicação ao salvar o rascunho do prontuário.", "retry");
    } finally {
      setIsSaving(false);
    }
  }

  async function handleConfirmSign(): Promise<void> {
    setIsSigning(true);
    setFeedbackError(null);
    setFeedbackSuccess(null);

    try {
      const isSaved = await autosave.save("manual", true);
      const target = recordRef.current;
      if (!isSaved || target === null) {
        setFeedbackError((previous) =>
          `${previous ?? "Não foi possível salvar o rascunho."} O prontuário não foi assinado.`,
        );
        setShowSignConfirmModal(false);
        return;
      }
      if (autosave.isDirtyNow()) {
        setFeedbackSuccess(null);
        setFeedbackError(
          "O texto mudou durante o salvamento. Revise e assine novamente.",
        );
        setShowSignConfirmModal(false);
        return;
      }

      const response = await apiFetch(`/api/v1/clinical-records/${target.id}/sign`, {
        method: "POST",
        credentials: "same-origin",
      });
      const json: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setFeedbackSuccess(null);
        setFeedbackError(extractApiErrorMessage(json, "Não foi possível assinar o prontuário."));
        setShowSignConfirmModal(false);
        return;
      }

      if (typeof json === "object" && json !== null && "data" in json) {
        const signed = json.data as ClinicalRecordDto;
        hydrateFromRecord(signed);
        setFeedbackSuccess(
          "Prontuário assinado com sucesso. Alterações futuras podem ser registradas como adendo.",
        );
      }
      setShowSignConfirmModal(false);
    } catch {
      setFeedbackSuccess(null);
      setFeedbackError("Erro de comunicação ao assinar o prontuário.");
      setShowSignConfirmModal(false);
    } finally {
      setIsSigning(false);
    }
  }

  async function handleCreateAddendum(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (record === null || !isSigned) {
      return;
    }

    const reason = addendumReason.trim();
    const content = addendumContent.trim();
    if (reason.length < 3 || content.length < 3) {
      setFeedbackError("Informe o motivo e o conteúdo do adendo (mínimo 3 caracteres).");
      return;
    }

    setIsSubmittingAddendum(true);
    setFeedbackError(null);
    setFeedbackSuccess(null);

    try {
      const response = await apiFetch(`/api/v1/clinical-records/${record.id}/addendums`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason, content }),
      });
      const json: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setFeedbackError(extractApiErrorMessage(json, "Não foi possível registrar o adendo."));
        return;
      }

      setAddendumReason("");
      setAddendumContent("");
      setFeedbackSuccess("Adendo registrado e vinculado ao prontuário assinado.");
      await loadCurrentRecord();
    } catch {
      setFeedbackError("Erro de comunicação ao registrar o adendo.");
    } finally {
      setIsSubmittingAddendum(false);
    }
  }

  async function handleTransitionEncounter(targetStatus: EncounterStatus): Promise<void> {
    setIsTransitioning(true);
    setFeedbackError(null);
    setFeedbackSuccess(null);

    try {
      if (targetStatus === "FINISHED" && autosave.isDirtyNow()) {
        const isSaved = await autosave.save("manual");
        if (!isSaved || autosave.isDirtyNow()) {
          setFeedbackSuccess(null);
          setFeedbackError((previous) =>
            `${previous ?? "Há alterações não salvas no prontuário."} O atendimento não foi finalizado.`,
          );
          return;
        }
        setFeedbackSuccess(null);
      }

      const response = await apiFetch(`/api/v1/encounters/${encounter.id}/transition`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          targetStatus,
          version: encounterVersion,
        }),
      });

      const json: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setFeedbackError(
          extractApiErrorMessage(json, "Não foi possível atualizar o status do atendimento."),
        );
        return;
      }

      if (
        typeof json === "object" &&
        json !== null &&
        "data" in json &&
        typeof json.data === "object" &&
        json.data !== null
      ) {
        const updated = json.data as { status?: EncounterStatus; version?: number };
        if (updated.status !== undefined) {
          setEncounterStatus(updated.status);
        }
        if (updated.version !== undefined) {
          setEncounterVersion(updated.version);
        }
      }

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

  const displayName = encounter.patient.socialName ?? encounter.patient.fullName;
  const ageYears = calculateAgeYears(encounter.patient.birthDate);
  const formattedCpf = formatCpf(encounter.patient.cpf);

  return (
    <div className="space-y-4">
      {/* Unified Sticky Patient + Allergy/Conditions Bar */}
      <header className="sticky top-14 z-20 rounded-2xl border border-[#C3E7EC] bg-white/95 shadow-sm backdrop-blur-xs">
        {/* Line 1: Patient Identity + Context Pills + Always-Reachable Primary Actions */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5">
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
            <Link
              href="/atendimento"
              className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[#C3E7EC] bg-[#F4FAFB] px-2.5 py-1 text-xs font-semibold text-[#1E7A84] transition-colors hover:bg-[#E6F6F8] hover:text-[#263547]"
            >
              ← Fila
            </Link>

            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="truncate text-base font-bold tracking-tight text-[#263547] sm:text-lg">
                  {displayName}
                </h1>
                <span
                  className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold ${ENCOUNTER_STATUS_CLASSES[encounterStatus]}`}
                >
                  {ENCOUNTER_STATUS_LABELS[encounterStatus]}
                </span>
                {isSigned && (
                  <span className="inline-flex items-center rounded-full border border-emerald-300 bg-emerald-100 px-2 py-0.5 text-[11px] font-bold text-emerald-900">
                    Assinado
                  </span>
                )}
              </div>

              <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-[#263547]/80">
                {encounter.patient.socialName !== null && (
                  <span className="text-slate-500">
                    Civil: {encounter.patient.fullName}
                  </span>
                )}
                <span className="tabular-nums">
                  {ageYears !== null ? `${ageYears} anos` : ""}
                  {ageYears !== null ? " · " : ""}
                  {formatBirthDatePtBr(encounter.patient.birthDate)}
                </span>
                {formattedCpf !== null && (
                  <span className="tabular-nums">CPF {formattedCpf}</span>
                )}
                <span className="rounded bg-[#E6F6F8] px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[#263547]">
                  Senha {encounter.queueNumber}
                </span>
                <span className="inline-flex items-center rounded-full border border-[#9ED8DF] bg-[#E6F6F8] px-2 py-0.5 text-[11px] font-semibold text-[#1E7A84]">
                  {encounter.specialty.namePt}
                </span>
                <span className="inline-flex items-center rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-semibold text-[#263547]">
                  {encounter.roomNamePt}
                </span>
              </div>
            </div>
          </div>

          {/* Primary Actions */}
          <div className="flex flex-wrap items-center gap-2">
            {/* Direct 1-Click Return Scheduling Button */}
            <button
              type="button"
              onClick={() => {
                openQuickReturnSchedule(30, encounter.specialty.id);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E7A84] bg-[#E6F6F8] px-3 py-1.5 text-xs font-semibold text-[#1E7A84] transition-colors hover:bg-[#D5EFF3] hover:text-[#263547]"
            >
              <svg
                aria-hidden="true"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={1.75}
                strokeLinecap="round"
                strokeLinejoin="round"
                className="h-3.5 w-3.5 shrink-0"
              >
                <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
                <line x1="16" y1="2" x2="16" y2="6" />
                <line x1="8" y1="2" x2="8" y2="6" />
                <line x1="3" y1="10" x2="21" y2="10" />
              </svg>
              <span>Agendar Retorno</span>
            </button>

            {/* Internal Referral / Return Suggestion Popover */}
            <div ref={referralPopoverRef} className="relative">
              <button
                type="button"
                aria-expanded={showReferralPopover}
                aria-haspopup="dialog"
                onClick={() => {
                  setReferralError(null);
                  setShowReferralPopover((prev) => !prev);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#9ED8DF] bg-[#F4FAFB] px-3 py-1.5 text-xs font-semibold text-[#1E7A84] transition-colors hover:bg-[#E6F6F8] hover:text-[#263547]"
              >
                <svg
                  aria-hidden="true"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={1.75}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="h-3.5 w-3.5 shrink-0"
                >
                  <path d="M5 12h14" />
                  <path d="m13 5 7 7-7 7" />
                </svg>
                <span>Encaminhar / Retorno</span>
              </button>

              {showReferralPopover && (
                <div
                  role="dialog"
                  aria-label="Encaminhamento interno ou sugestão de retorno"
                  className="absolute right-0 top-full z-40 mt-2 w-80 rounded-2xl border border-[#C3E7EC] bg-white p-3.5 shadow-lg sm:w-96"
                >
                  <div className="mb-2.5 flex items-center justify-between gap-2">
                    <h3 className="text-xs font-bold text-[#263547]">
                      Notificar Recepção
                    </h3>
                    <button
                      type="button"
                      onClick={() => {
                        setShowReferralPopover(false);
                      }}
                      className="rounded px-1.5 py-0.5 text-xs font-semibold text-[#263547]/65 hover:bg-[#F4FAFB] hover:text-[#263547]"
                    >
                      Fechar
                    </button>
                  </div>

                  <div
                    role="tablist"
                    aria-label="Tipo de solicitação"
                    className="mb-3 grid grid-cols-2 gap-1 rounded-xl border border-[#C3E7EC] bg-[#F4FAFB] p-1"
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={referralMode === "INTERNAL_REFERRAL"}
                      onClick={() => {
                        setReferralMode("INTERNAL_REFERRAL");
                        setReferralError(null);
                      }}
                      className={`rounded-lg px-2 py-1.5 text-[11px] font-semibold transition-colors ${
                        referralMode === "INTERNAL_REFERRAL"
                          ? "bg-[#263547] text-white shadow-2xs"
                          : "text-[#263547] hover:bg-[#E6F6F8]"
                      }`}
                    >
                      Encaminhar Hoje
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={referralMode === "RETURN_SUGGESTION"}
                      onClick={() => {
                        setReferralMode("RETURN_SUGGESTION");
                        setReferralError(null);
                      }}
                      className={`rounded-lg px-2 py-1.5 text-[11px] font-semibold transition-colors ${
                        referralMode === "RETURN_SUGGESTION"
                          ? "bg-[#263547] text-white shadow-2xs"
                          : "text-[#263547] hover:bg-[#E6F6F8]"
                      }`}
                    >
                      Sugerir Retorno
                    </button>
                  </div>

                  {referralError !== null && (
                    <div
                      role="alert"
                      className="mb-2.5 rounded-lg border border-red-300 bg-red-50 px-2.5 py-1.5 text-[11px] font-medium text-red-800"
                    >
                      {referralError}
                    </div>
                  )}

                  <form
                    onSubmit={(event) => {
                      void handleSubmitReferral(event);
                    }}
                    className="space-y-2.5"
                  >
                    {referralMode === "INTERNAL_REFERRAL" ? (
                      <div>
                        <label
                          htmlFor="referral-target-specialty"
                          className="mb-1 block text-[11px] font-semibold text-[#263547]"
                        >
                          Especialidade de destino *
                        </label>
                        <select
                          id="referral-target-specialty"
                          required
                          disabled={isLoadingCatalog}
                          value={referralTargetSpecialtyId}
                          onChange={(event) => {
                            setReferralTargetSpecialtyId(event.target.value);
                          }}
                          className="w-full rounded-lg border border-[#C3E7EC] bg-white px-2.5 py-1.5 text-xs text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]"
                        >
                          <option value="">
                            {isLoadingCatalog
                              ? "Carregando especialidades..."
                              : "Selecione a especialidade..."}
                          </option>
                          {catalogSpecialties.map((spec) => (
                            <option key={spec.id} value={spec.id}>
                              {spec.namePt}
                            </option>
                          ))}
                        </select>
                      </div>
                    ) : (
                      <div className="space-y-2">
                        <div>
                          <span className="mb-1 block text-[11px] font-semibold text-[#263547]">
                            Prazo sugerido de retorno *
                          </span>
                          <div className="flex flex-wrap items-center gap-1.5">
                            {RETURN_DAY_PRESETS.map((days) => {
                              const isSelected = returnDaysInput === String(days);
                              return (
                                <button
                                  key={days}
                                  type="button"
                                  onClick={() => {
                                    setReturnDaysInput(String(days));
                                  }}
                                  className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold tabular-nums transition-colors ${
                                    isSelected
                                      ? "border-[#1E7A84] bg-[#E6F6F8] text-[#1E7A84]"
                                      : "border-[#C3E7EC] bg-white text-[#263547] hover:bg-[#F4FAFB]"
                                  }`}
                                >
                                  {days} dias
                                </button>
                              );
                            })}
                            <div className="flex items-center gap-1">
                              <input
                                id="return-custom-days"
                                aria-label="Dias personalizados para retorno"
                                type="number"
                                min={1}
                                max={3650}
                                value={returnDaysInput}
                                onChange={(event) => {
                                  setReturnDaysInput(event.target.value);
                                }}
                                className="w-16 rounded-lg border border-[#C3E7EC] bg-white px-2 py-1 text-xs tabular-nums text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]"
                              />
                              <span className="text-[11px] text-[#263547]/75">dias</span>
                            </div>
                          </div>
                        </div>

                        {catalogSpecialties.length > 0 && (
                          <div>
                            <label
                              htmlFor="return-target-specialty"
                              className="mb-1 block text-[11px] font-semibold text-[#263547]"
                            >
                              Especialidade do retorno
                            </label>
                            <select
                              id="return-target-specialty"
                              value={referralTargetSpecialtyId || encounter.specialty.id}
                              onChange={(event) => {
                                setReferralTargetSpecialtyId(event.target.value);
                              }}
                              className="w-full rounded-lg border border-[#C3E7EC] bg-white px-2.5 py-1.5 text-xs text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]"
                            >
                              {catalogSpecialties.map((spec) => (
                                <option key={spec.id} value={spec.id}>
                                  {spec.namePt}
                                </option>
                              ))}
                            </select>
                          </div>
                        )}
                      </div>
                    )}

                    <div>
                      <label
                        htmlFor="referral-notes"
                        className="mb-1 block text-[11px] font-semibold text-[#263547]"
                      >
                        Observação para a recepção
                      </label>
                      <textarea
                        id="referral-notes"
                        rows={2}
                        maxLength={2000}
                        value={referralNotes}
                        onChange={(event) => {
                          setReferralNotes(event.target.value);
                        }}
                        placeholder={
                          referralMode === "INTERNAL_REFERRAL"
                            ? "Ex.: Realizar USG de abdome hoje após consulta..."
                            : "Ex.: Retornar com resultados dos exames laboratoriais..."
                        }
                        className="w-full rounded-lg border border-[#C3E7EC] bg-white px-2.5 py-1.5 text-xs text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]"
                      />
                    </div>

                    {referralMode === "RETURN_SUGGESTION" ? (
                      <div className="space-y-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            const parsed = Number.parseInt(returnDaysInput.trim(), 10);
                            const days =
                              Number.isInteger(parsed) && parsed >= 1 && parsed <= 3650
                                ? parsed
                                : 30;
                            openQuickReturnSchedule(
                              days,
                              referralTargetSpecialtyId.trim().length > 0
                                ? referralTargetSpecialtyId
                                : encounter.specialty.id,
                            );
                          }}
                          className="w-full rounded-xl bg-[#1E7A84] px-3 py-2 text-xs font-semibold text-white shadow-2xs transition-colors hover:bg-[#17626A]"
                        >
                          Ver Disponibilidade e Agendar
                        </button>
                        <button
                          type="submit"
                          disabled={isSubmittingReferral}
                          className="w-full rounded-xl border border-[#C3E7EC] bg-[#F4FAFB] px-3 py-1.5 text-xs font-semibold text-[#263547] transition-colors hover:bg-[#E6F6F8] disabled:opacity-60"
                        >
                          {isSubmittingReferral
                            ? "Avisando recepção..."
                            : "Avisar Recepção"}
                        </button>
                      </div>
                    ) : (
                      <button
                        type="submit"
                        disabled={isSubmittingReferral}
                        className="w-full rounded-xl bg-[#1E7A84] px-3 py-2 text-xs font-semibold text-white shadow-2xs transition-colors hover:bg-[#17626A] disabled:opacity-60"
                      >
                        {isSubmittingReferral
                          ? "Enviando à recepção..."
                          : "Enviar Encaminhamento à Recepção"}
                      </button>
                    )}
                  </form>
                </div>
              )}
            </div>

            {!isSigned && !isLoadingRecord && recordLoadError === null && (
              <>
                <DraftStatus
                  isSaving={isSaving}
                  isDirty={autosave.isDirty}
                  lastSavedAt={autosave.lastSavedAt}
                  problem={autosave.hasAutosaveFailed ? saveProblem : null}
                />
                <button
                  type="button"
                  disabled={isSaving || isSigning}
                  onClick={() => {
                    void autosave.save("manual", true);
                  }}
                  className="rounded-lg border border-[#263547] bg-white px-3 py-1.5 text-xs font-semibold text-[#263547] transition-colors hover:bg-[#E6F6F8] disabled:opacity-60"
                >
                  {isSaving ? "Salvando..." : "Salvar Rascunho"}
                </button>
                <button
                  type="button"
                  disabled={isSaving || isSigning}
                  onClick={() => {
                    setShowSignConfirmModal(true);
                  }}
                  className="rounded-lg bg-[#1E7A84] px-3 py-1.5 text-xs font-semibold text-white shadow-2xs transition-colors hover:bg-[#17626A] disabled:opacity-60"
                >
                  Assinar Prontuário
                </button>
              </>
            )}

            {(encounterStatus === "WAITING" || encounterStatus === "CALLED") && (
              <button
                type="button"
                disabled={isTransitioning}
                onClick={() => {
                  void handleTransitionEncounter("IN_PROGRESS");
                }}
                className="rounded-lg border border-[#1E7A84] bg-[#E6F6F8] px-3 py-1.5 text-xs font-semibold text-[#1E7A84] transition-colors hover:bg-[#9ED8DF]/40 disabled:opacity-60"
              >
                {isTransitioning ? "Atualizando..." : "Iniciar Atendimento"}
              </button>
            )}

            {encounterStatus === "IN_PROGRESS" && (
              <button
                type="button"
                disabled={isTransitioning}
                onClick={() => {
                  void handleTransitionEncounter("FINISHED");
                }}
                className="rounded-lg bg-[#263547] px-3 py-1.5 text-xs font-semibold text-white shadow-2xs transition-colors hover:bg-[#1B2735] disabled:opacity-60"
              >
                {isTransitioning ? "Finalizando..." : "Finalizar Atendimento"}
              </button>
            )}
          </div>
        </div>

        {/* Line 2: Attached Allergies, Chronic Conditions & Active Medications Strips */}
        <AllergiesBanner patientId={encounter.patient.id} embedded />
        <ConditionsStrip patientId={encounter.patient.id} />
        <MedicationsStrip patientId={encounter.patient.id} />
      </header>

      {/* Global Feedback Alerts */}
      {feedbackError !== null && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-xl border border-red-300 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-900"
        >
          <span>{feedbackError}</span>
          <button
            type="button"
            onClick={() => {
              setFeedbackError(null);
            }}
            className="shrink-0 font-semibold text-red-800 hover:underline"
          >
            Fechar
          </button>
        </div>
      )}

      {feedbackSuccess !== null && (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-900"
        >
          <span>{feedbackSuccess}</span>
          <button
            type="button"
            onClick={() => {
              setFeedbackSuccess(null);
            }}
            className="shrink-0 font-semibold text-emerald-800 hover:underline"
          >
            Fechar
          </button>
        </div>
      )}

      {/* 2-Column Split Workspace */}
      <div className="grid items-start gap-4 xl:grid-cols-12">
        {/* Left Column (8 cols): SOAP + Codes + Specialty Forms + Addendums */}
        <div className="space-y-4 xl:col-span-8">
          {/* Signed immutability banner */}
          {isSigned && record !== null && (
            <div className="rounded-2xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-emerald-950">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex rounded-full bg-emerald-700 px-2 py-0.5 text-[11px] font-bold text-white">
                      Assinado
                    </span>
                    <span className="text-sm font-bold">Prontuário Assinado</span>
                  </div>
                  <p className="mt-1 text-xs text-emerald-900">
                    Assinado por <strong>{record.professional.fullName}</strong> (
                    {record.professional.councilType} {record.professional.councilNumber}/
                    {record.professional.councilUf}) em{" "}
                    {formatDateTimeBahia(record.signedAt).replace(", ", " às ")}. Alterações diretas
                    estão bloqueadas; registre complementações na seção de Adendos abaixo.
                  </p>
                </div>
              </div>
            </div>
          )}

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
              {/* SOAP Editor */}
              <section className="rounded-2xl border border-[#C3E7EC] bg-white p-4 shadow-2xs">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-[#E6F6F8] pb-2.5">
                  <div>
                    <h2 className="text-sm font-bold text-[#263547]">
                      Evolução Clínica (SOAP)
                    </h2>
                    <p className="text-xs text-[#263547]/70">
                      {isSigned
                        ? "Visualização somente leitura do prontuário assinado."
                        : "Salve como rascunho durante a consulta e assine ao concluir."}
                    </p>
                  </div>
                  {record !== null && !isSigned && (
                    <span className="rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold tabular-nums text-amber-800">
                      Rascunho • {formatDateTimeBahia(record.updatedAt)}
                    </span>
                  )}
                </div>

                <div className="grid gap-3 md:grid-cols-2">
                  <div>
                    <div className="mb-1 flex items-center justify-between gap-2">
                      <label
                        htmlFor="soap-subjective"
                        className="block text-xs font-bold uppercase tracking-wide text-[#1E7A84]"
                      >
                        S — Subjetivo
                      </label>
                      {!isSigned && (
                        <VoiceDictationButton
                          ariaLabel="Ditar campo Subjetivo"
                          onTranscript={(chunk) => {
                            setSubjective((prev) => appendDictatedText(prev, chunk));
                          }}
                        />
                      )}
                    </div>
                    <textarea
                      id="soap-subjective"
                      rows={4}
                      disabled={isSigned}
                      value={subjective}
                      onChange={(event) => {
                        setSubjective(event.target.value);
                      }}
                      placeholder="Queixa principal, história da doença atual, sintomas relatados pelo paciente..."
                      className="w-full rounded-xl border border-[#C3E7EC] px-3 py-2 text-sm text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF] disabled:bg-slate-50"
                    />
                  </div>

                  <div>
                    <div className="mb-1 flex items-center justify-between gap-2">
                      <label
                        htmlFor="soap-objective"
                        className="block text-xs font-bold uppercase tracking-wide text-[#1E7A84]"
                      >
                        O — Objetivo
                      </label>
                      {!isSigned && (
                        <VoiceDictationButton
                          ariaLabel="Ditar campo Objetivo"
                          onTranscript={(chunk) => {
                            setObjective((prev) => appendDictatedText(prev, chunk));
                          }}
                        />
                      )}
                    </div>
                    <textarea
                      id="soap-objective"
                      rows={4}
                      disabled={isSigned}
                      value={objective}
                      onChange={(event) => {
                        setObjective(event.target.value);
                      }}
                      placeholder="Achados do exame físico, sinais vitais, resultados de exames trazidos..."
                      className="w-full rounded-xl border border-[#C3E7EC] px-3 py-2 text-sm text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF] disabled:bg-slate-50"
                    />
                  </div>

                  <div>
                    <div className="mb-1 flex items-center justify-between gap-2">
                      <label
                        htmlFor="soap-assessment"
                        className="block text-xs font-bold uppercase tracking-wide text-[#1E7A84]"
                      >
                        A — Avaliação
                      </label>
                      {!isSigned && (
                        <VoiceDictationButton
                          ariaLabel="Ditar campo Avaliação"
                          onTranscript={(chunk) => {
                            setAssessment((prev) => appendDictatedText(prev, chunk));
                          }}
                        />
                      )}
                    </div>
                    <textarea
                      id="soap-assessment"
                      rows={4}
                      disabled={isSigned}
                      value={assessment}
                      onChange={(event) => {
                        setAssessment(event.target.value);
                      }}
                      placeholder="Hipóteses diagnósticas, raciocínio clínico e evolução do quadro..."
                      className="w-full rounded-xl border border-[#C3E7EC] px-3 py-2 text-sm text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF] disabled:bg-slate-50"
                    />
                  </div>

                  <div>
                    <div className="mb-1 flex items-center justify-between gap-2">
                      <label
                        htmlFor="soap-plan"
                        className="block text-xs font-bold uppercase tracking-wide text-[#1E7A84]"
                      >
                        P — Plano Terapêutico
                      </label>
                      {!isSigned && (
                        <VoiceDictationButton
                          ariaLabel="Ditar campo Plano Terapêutico"
                          onTranscript={(chunk) => {
                            setPlan((prev) => appendDictatedText(prev, chunk));
                          }}
                        />
                      )}
                    </div>
                    <textarea
                      id="soap-plan"
                      rows={4}
                      disabled={isSigned}
                      value={plan}
                      onChange={(event) => {
                        setPlan(event.target.value);
                      }}
                      placeholder="Conduta, prescrições, exames solicitados, orientações e seguimento..."
                      className="w-full rounded-xl border border-[#C3E7EC] px-3 py-2 text-sm text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF] disabled:bg-slate-50"
                    />
                  </div>
                </div>

                {/* Inline 3-col CID-10 & CIAP-2 Autocomplete */}
                <div className="mt-4 grid gap-3 border-t border-[#E6F6F8] pt-3 md:grid-cols-3">
                  <CodeAutocomplete
                    system="CID10"
                    label="CID-10 Principal"
                    placeholder="Buscar CID-10 (ex.: J30, asma)..."
                    selectedCodes={primaryCid10Code !== null ? [primaryCid10Code] : []}
                    maxCodes={1}
                    disabled={isSigned}
                    onAddCode={(code) => {
                      setPrimaryCid10Code(code);
                    }}
                    onRemoveCode={() => {
                      setPrimaryCid10Code(null);
                    }}
                  />

                  <CodeAutocomplete
                    system="CID10"
                    label="CID-10 Secundários"
                    placeholder="Adicionar CID-10 secundário..."
                    selectedCodes={secondaryCid10Codes}
                    disabled={isSigned}
                    onAddCode={(code) => {
                      if (!secondaryCid10Codes.includes(code)) {
                        setSecondaryCid10Codes([...secondaryCid10Codes, code]);
                      }
                    }}
                    onRemoveCode={(code) => {
                      setSecondaryCid10Codes(secondaryCid10Codes.filter((c) => c !== code));
                    }}
                  />

                  <CodeAutocomplete
                    system="CIAP2"
                    label="Códigos CIAP-2"
                    placeholder="Buscar CIAP-2 (ex.: R97, tosse)..."
                    selectedCodes={ciap2Codes}
                    disabled={isSigned}
                    onAddCode={(code) => {
                      if (!ciap2Codes.includes(code)) {
                        setCiap2Codes([...ciap2Codes, code]);
                      }
                    }}
                    onRemoveCode={(code) => {
                      setCiap2Codes(ciap2Codes.filter((c) => c !== code));
                    }}
                  />
                </div>
              </section>

              {/* Dynamic Specialty Section */}
              <SpecialtyForms
                patientId={encounter.patient.id}
                encounterId={encounter.id}
                clinicalRecordId={record?.id ?? null}
                payload={specialtyPayload}
                disabled={isSigned}
                onChange={setSpecialtyPayload}
              />

              {/* Addendums Section (when SIGNED) */}
              {isSigned && record !== null && (
                <section className="rounded-2xl border border-[#C3E7EC] bg-white p-4 shadow-2xs">
                  <h3 className="text-sm font-bold text-[#263547]">
                    Adendos ao Prontuário ({record.addendums.length})
                  </h3>
                  <p className="mt-0.5 text-xs text-[#263547]/70">
                    Adendos são anexados de forma permanente com data, hora e identificação do
                    profissional.
                  </p>

                  {record.addendums.length > 0 && (
                    <ul className="mt-3 space-y-2.5">
                      {record.addendums.map((addendum) => (
                        <li
                          key={addendum.id}
                          className="rounded-xl border border-amber-200 bg-amber-50/70 p-3"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-xs font-bold text-amber-950">
                              Motivo: {addendum.reason}
                            </span>
                            <span className="text-[11px] tabular-nums text-amber-900/75">
                              {formatDateTimeBahia(addendum.createdAt).replace(", ", " às ")}
                            </span>
                          </div>
                          <p className="mt-1 whitespace-pre-wrap text-sm text-[#263547]">
                            {addendum.content}
                          </p>
                          <p className="mt-1.5 text-[11px] text-amber-900/80">
                            Registrado por {addendum.author.fullName} (
                            {addendum.author.councilType} {addendum.author.councilNumber}/
                            {addendum.author.councilUf}) em{" "}
                            {formatDateTimeBahia(addendum.createdAt)}
                          </p>
                        </li>
                      ))}
                    </ul>
                  )}

                  <form
                    onSubmit={(event) => {
                      void handleCreateAddendum(event);
                    }}
                    className="mt-3 space-y-2.5 rounded-xl border border-[#C3E7EC] bg-[#F4FAFB] p-3.5"
                  >
                    <h4 className="text-xs font-bold uppercase tracking-wide text-[#1E7A84]">
                      Adicionar Adendo
                    </h4>

                    <div>
                      <label
                        htmlFor="addendum-reason"
                        className="mb-1 block text-xs font-semibold text-[#263547]"
                      >
                        Motivo do Adendo *
                      </label>
                      <input
                        id="addendum-reason"
                        type="text"
                        required
                        minLength={3}
                        maxLength={120}
                        value={addendumReason}
                        onChange={(event) => {
                          setAddendumReason(event.target.value);
                        }}
                        placeholder="Ex.: Resultado de exame laboratorial posterior, ajuste de conduta"
                        className="w-full rounded-lg border border-[#C3E7EC] bg-white px-3 py-1.5 text-sm text-[#263547]"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="addendum-content"
                        className="mb-1 block text-xs font-semibold text-[#263547]"
                      >
                        Conteúdo do Adendo *
                      </label>
                      <textarea
                        id="addendum-content"
                        rows={3}
                        required
                        minLength={3}
                        value={addendumContent}
                        onChange={(event) => {
                          setAddendumContent(event.target.value);
                        }}
                        placeholder="Descreva a informação complementar a ser anexada ao prontuário..."
                        className="w-full rounded-xl border border-[#C3E7EC] bg-white px-3 py-2 text-sm text-[#263547]"
                      />
                    </div>

                    <div className="flex justify-end">
                      <button
                        type="submit"
                        disabled={isSubmittingAddendum}
                        className="rounded-xl bg-[#263547] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1B2735] disabled:opacity-60"
                      >
                        {isSubmittingAddendum ? "Registrando Adendo..." : "Registrar Adendo"}
                      </button>
                    </div>
                  </form>
                </section>
              )}
            </>
          )}
        </div>

        {/* Right Column (4 cols, sticky): 3-Tab Context Sidebar (Histórico | Exames | Documentos) */}
        <aside
          aria-label="Contexto clínico, exames e documentos"
          className="overflow-hidden rounded-2xl border border-[#C3E7EC] bg-white shadow-2xs xl:sticky xl:top-56 xl:col-span-4 xl:max-h-[calc(100vh-15rem)] xl:overflow-y-auto"
        >
          <div
            role="tablist"
            aria-label="Painel lateral do atendimento"
            className="sticky top-0 z-10 grid grid-cols-3 gap-1 border-b border-[#C3E7EC] bg-[#F4FAFB] p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={sidebarTab === "history"}
              onClick={() => {
                setSidebarTab("history");
              }}
              className={`rounded-xl px-2 py-2 text-xs font-semibold transition-colors ${
                sidebarTab === "history"
                  ? "bg-[#263547] text-white shadow-2xs"
                  : "text-[#263547] hover:bg-[#E6F6F8]"
              }`}
            >
              Histórico{historyCount !== null ? ` (${historyCount})` : ""}
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={sidebarTab === "exams"}
              onClick={() => {
                setSidebarTab("exams");
              }}
              className={`rounded-xl px-2 py-2 text-xs font-semibold transition-colors ${
                sidebarTab === "exams"
                  ? "bg-[#263547] text-white shadow-2xs"
                  : "text-[#263547] hover:bg-[#E6F6F8]"
              }`}
            >
              Exames{examsCount !== null ? ` (${examsCount})` : ""}
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={sidebarTab === "documents"}
              onClick={() => {
                setSidebarTab("documents");
              }}
              className={`rounded-xl px-2 py-2 text-xs font-semibold transition-colors ${
                sidebarTab === "documents"
                  ? "bg-[#263547] text-white shadow-2xs"
                  : "text-[#263547] hover:bg-[#E6F6F8]"
              }`}
            >
              Documentos{documentsCount !== null ? ` (${documentsCount})` : ""}
            </button>
          </div>

          <div className={sidebarTab === "history" ? "block" : "hidden"}>
            <HistoryPanel
              patientId={encounter.patient.id}
              currentEncounterId={encounter.id}
              onCountChange={setHistoryCount}
            />
          </div>

          <div className={sidebarTab === "exams" ? "block" : "hidden"}>
            <ExamsPanel
              patientId={encounter.patient.id}
              encounterId={encounter.id}
              clinicalRecordId={record?.id ?? null}
              refreshKey={examRefreshKey}
              canInsertToSoap={!isSigned && !isLoadingRecord && recordLoadError === null}
              onInsertToSoap={(formattedText) => {
                if (isSigned || isLoadingRecord || recordLoadError !== null) {
                  return;
                }
                setObjective((prev) => appendObjectiveLine(prev, formattedText));
                setFeedbackError(null);
                setFeedbackSuccess("Resultado de exame inserido no campo Objetivo (SOAP).");
              }}
              onCountChange={setExamsCount}
            />
          </div>

          <div className={sidebarTab === "documents" ? "block" : "hidden"}>
            <DocumentsPanel
              encounterId={encounter.id}
              patientId={encounter.patient.id}
              primaryCid10Code={primaryCid10Code}
              specialtyPayload={specialtyPayload}
              onCountChange={handleDocumentsCountChange}
            />
          </div>
        </aside>
      </div>

      {/* CFM Immutability Confirmation Modal */}
      {showSignConfirmModal && (
        <ModalDialog
          labelledBy="sign-confirm-title"
          busy={isSigning}
          onClose={() => {
            setShowSignConfirmModal(false);
          }}
          className="max-w-md rounded-2xl border-[#C3E7EC] p-6"
        >
          <h2 id="sign-confirm-title" className="text-lg font-bold text-[#263547]">
            Confirmar Assinatura do Prontuário
          </h2>
          <p className="mt-2 text-sm text-[#263547]/85">
            Após a assinatura, este prontuário torna-se <strong>definitivo</strong> e não poderá
            mais ser editado ou excluído.
          </p>
          <p className="mt-2 text-xs text-slate-600">
            Qualquer correção ou complementação futura poderá ser registrada como um{" "}
            <strong>Adendo</strong>.
          </p>

          <div className="mt-5 flex justify-end gap-2.5">
            <button
              type="button"
              data-autofocus
              disabled={isSigning}
              onClick={() => {
                setShowSignConfirmModal(false);
              }}
              className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-[#263547] hover:bg-slate-50 disabled:opacity-60"
            >
              Revisar Rascunho
            </button>
            <button
              type="button"
              disabled={isSigning}
              onClick={() => {
                void handleConfirmSign();
              }}
              className="rounded-xl bg-[#1E7A84] px-4 py-2 text-sm font-semibold text-white hover:bg-[#17626A] disabled:opacity-60"
            >
              {isSigning ? "Assinando..." : "Confirmar e Assinar"}
            </button>
          </div>
        </ModalDialog>
      )}
      <QuickScheduleModal
        open={showQuickScheduleModal}
        onClose={() => setShowQuickScheduleModal(false)}
        patientId={encounter.patient.id}
        patientName={displayName}
        defaultDate={quickScheduleDefaultDate}
        defaultProfessionalId={encounter.professionalId}
        defaultSpecialtyId={quickScheduleDefaultSpecialtyId}
        title="Agendar Retorno"
        onScheduled={(result) => {
          setFeedbackError(null);
          setFeedbackSuccess(
            `Retorno agendado para ${formatShortDatePtBr(result.date)} às ${result.startLabel} com ${result.professionalName}.`,
          );
        }}
      />
    </div>
  );
}
