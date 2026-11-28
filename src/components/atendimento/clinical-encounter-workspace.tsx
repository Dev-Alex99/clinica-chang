"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import type { EncounterStatus } from "@/db/schema/enums";
import type { SpecialtyPayload } from "@/lib/clinical/clinical-schemas";
import { AllergiesBanner } from "./clinical/allergies-banner";
import { CodeAutocomplete } from "./clinical/code-autocomplete";
import { DocumentsPanel } from "./clinical/documents-panel";
import { HistoryPanel } from "./clinical/history-panel";
import { SpecialtyForms } from "./clinical/specialty-forms";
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

type WorkspaceTab = "soap" | "documents" | "history";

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

  const [activeTab, setActiveTab] = useState<WorkspaceTab>("soap");
  const [documentsCount, setDocumentsCount] = useState<number | null>(null);
  const [historyCount, setHistoryCount] = useState<number | null>(null);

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

  // Addendum form state
  const [addendumReason, setAddendumReason] = useState("");
  const [addendumContent, setAddendumContent] = useState("");
  const [isSubmittingAddendum, setIsSubmittingAddendum] = useState(false);

  const hydrateFromRecord = useCallback((loaded: ClinicalRecordDto): void => {
    setRecord(loaded);
    setSubjective(loaded.subjective ?? "");
    setObjective(loaded.objective ?? "");
    setAssessment(loaded.assessment ?? "");
    setPlan(loaded.plan ?? "");
    setPrimaryCid10Code(loaded.primaryCid10Code);
    setSecondaryCid10Codes(loaded.secondaryCid10Codes);
    setCiap2Codes(loaded.ciap2Codes);
    setSpecialtyPayload(loaded.specialtyPayload);
  }, []);

  const loadCurrentRecord = useCallback(async (): Promise<void> => {
    setIsLoadingRecord(true);
    setFeedbackError(null);
    try {
      const response = await fetch(
        `/api/v1/clinical-records?encounterId=${encodeURIComponent(encounter.id)}&limit=1`,
        {
          method: "GET",
          credentials: "same-origin",
          cache: "no-store",
        },
      );
      const json: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setFeedbackError(
          extractApiErrorMessage(json, "Não foi possível carregar o prontuário deste atendimento."),
        );
        return;
      }
      if (
        typeof json === "object" &&
        json !== null &&
        "data" in json &&
        Array.isArray(json.data) &&
        json.data.length > 0
      ) {
        const first = json.data[0] as ClinicalRecordDto;
        hydrateFromRecord(first);
      }
    } catch {
      setFeedbackError("Erro de comunicação ao carregar o prontuário clínico.");
    } finally {
      setIsLoadingRecord(false);
    }
  }, [encounter.id, hydrateFromRecord]);

  useEffect(() => {
    void loadCurrentRecord();
  }, [loadCurrentRecord]);

  const isSigned = record?.status === "SIGNED";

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

  async function saveDraft(): Promise<ClinicalRecordDto | null> {
    if (isSigned) {
      return record;
    }

    setIsSaving(true);
    setFeedbackError(null);
    setFeedbackSuccess(null);

    try {
      const bodyPayload = buildRecordPayloadBody();
      const isNew = record === null;
      const url = isNew
        ? "/api/v1/clinical-records"
        : `/api/v1/clinical-records/${record.id}`;
      const method = isNew ? "POST" : "PATCH";

      const requestBody = isNew
        ? {
            encounterId: encounter.id,
            patientId: encounter.patient.id,
            specialtyId: encounter.specialty.id,
            ...bodyPayload,
          }
        : bodyPayload;

      const response = await fetch(url, {
        method,
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(requestBody),
      });

      const json: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setFeedbackError(extractApiErrorMessage(json, "Não foi possível salvar o rascunho."));
        return null;
      }

      if (typeof json === "object" && json !== null && "data" in json) {
        const saved = json.data as ClinicalRecordDto;
        hydrateFromRecord(saved);
        setFeedbackSuccess("Rascunho do prontuário salvo com sucesso.");
        return saved;
      }

      return null;
    } catch {
      setFeedbackError("Erro de comunicação ao salvar o rascunho do prontuário.");
      return null;
    } finally {
      setIsSaving(false);
    }
  }

  async function handleConfirmSign(): Promise<void> {
    setIsSigning(true);
    setFeedbackError(null);
    setFeedbackSuccess(null);

    try {
      // Ensure latest edits are persisted before signing
      const saved = await saveDraft();
      const targetId = saved?.id ?? record?.id;
      if (targetId === undefined) {
        setShowSignConfirmModal(false);
        return;
      }

      const response = await fetch(`/api/v1/clinical-records/${targetId}/sign`, {
        method: "POST",
        credentials: "same-origin",
      });
      const json: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setFeedbackError(extractApiErrorMessage(json, "Não foi possível assinar o prontuário."));
        setShowSignConfirmModal(false);
        return;
      }

      if (typeof json === "object" && json !== null && "data" in json) {
        const signed = json.data as ClinicalRecordDto;
        hydrateFromRecord(signed);
        setFeedbackSuccess(
          "Prontuário assinado eletronicamente com hash SHA-256. Registro agora é imutável conforme normas do CFM.",
        );
      }
      setShowSignConfirmModal(false);
    } catch {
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
      const response = await fetch(`/api/v1/clinical-records/${record.id}/addendums`, {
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
      const response = await fetch(`/api/v1/encounters/${encounter.id}/transition`, {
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
    <div className="space-y-5">
      {/* 1. Persistent Red Allergies Banner at the very top */}
      <AllergiesBanner patientId={encounter.patient.id} />

      {/* 2. Encounter Header */}
      <header className="rounded-2xl border border-[#C3E7EC] bg-white p-5 shadow-2xs">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-2">
            <Link
              href="/atendimento"
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#1E7A84] hover:text-[#263547] hover:underline"
            >
              ← Voltar para Minha Fila
            </Link>

            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-xl font-bold text-[#263547] sm:text-2xl">
                {displayName}
              </h1>
              <span
                className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${ENCOUNTER_STATUS_CLASSES[encounterStatus]}`}
              >
                {ENCOUNTER_STATUS_LABELS[encounterStatus]}
              </span>
              {isSigned && (
                <span className="inline-flex items-center rounded-full border border-emerald-300 bg-emerald-100 px-2.5 py-0.5 text-xs font-bold text-emerald-900">
                  Prontuário Assinado
                </span>
              )}
            </div>

            {encounter.patient.socialName !== null && (
              <p className="text-xs text-slate-500">
                Nome civil: {encounter.patient.fullName}
              </p>
            )}

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#263547]/80">
              <span>
                <strong>Nascimento:</strong> {formatBirthDatePtBr(encounter.patient.birthDate)}
                {ageYears !== null ? ` (${ageYears} anos)` : ""}
              </span>
              {formattedCpf !== null && (
                <span>
                  <strong>CPF:</strong> {formattedCpf}
                </span>
              )}
              {encounter.patient.cns !== null && (
                <span>
                  <strong>CNS:</strong> {encounter.patient.cns}
                </span>
              )}
              <span>
                <strong>Senha:</strong> {encounter.queueNumber}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <span className="inline-flex items-center rounded-full border border-[#9ED8DF] bg-[#E6F6F8] px-3 py-0.5 text-xs font-semibold text-[#1E7A84]">
                {encounter.specialty.namePt}
              </span>
              <span className="inline-flex items-center rounded-full border border-slate-200 bg-slate-50 px-3 py-0.5 text-xs font-semibold text-[#263547]">
                {encounter.roomNamePt}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {(encounterStatus === "WAITING" || encounterStatus === "CALLED") && (
              <button
                type="button"
                disabled={isTransitioning}
                onClick={() => {
                  void handleTransitionEncounter("IN_PROGRESS");
                }}
                className="rounded-xl border border-[#1E7A84] bg-[#E6F6F8] px-4 py-2.5 text-sm font-semibold text-[#1E7A84] transition-colors hover:bg-[#9ED8DF]/40 disabled:opacity-60"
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
                className="rounded-xl bg-[#263547] px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-[#1B2735] disabled:opacity-60"
              >
                {isTransitioning ? "Finalizando..." : "Finalizar Atendimento"}
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Global Feedback Alerts */}
      {feedbackError !== null && (
        <div
          role="alert"
          className="rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm font-medium text-red-900"
        >
          {feedbackError}
        </div>
      )}

      {feedbackSuccess !== null && (
        <div
          role="status"
          className="rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-900"
        >
          {feedbackSuccess}
        </div>
      )}

      {/* 3. Workspace Tabs */}
      <div
        role="tablist"
        aria-label="Abas do atendimento clínico"
        className="flex flex-wrap gap-2 border-b border-[#C3E7EC] pb-2"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "soap"}
          onClick={() => {
            setActiveTab("soap");
          }}
          className={`rounded-xl px-4 py-2 text-sm font-semibold transition-colors ${
            activeTab === "soap"
              ? "bg-[#263547] text-white shadow-2xs"
              : "bg-white text-[#263547] hover:bg-[#E6F6F8]"
          }`}
        >
          Prontuário &amp; SOAP
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "documents"}
          onClick={() => {
            setActiveTab("documents");
          }}
          className={`rounded-xl px-4 py-2 text-sm font-semibold transition-colors ${
            activeTab === "documents"
              ? "bg-[#263547] text-white shadow-2xs"
              : "bg-white text-[#263547] hover:bg-[#E6F6F8]"
          }`}
        >
          Documentos (PDF){documentsCount !== null ? ` (${documentsCount})` : ""}
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "history"}
          onClick={() => {
            setActiveTab("history");
          }}
          className={`rounded-xl px-4 py-2 text-sm font-semibold transition-colors ${
            activeTab === "history"
              ? "bg-[#263547] text-white shadow-2xs"
              : "bg-white text-[#263547] hover:bg-[#E6F6F8]"
          }`}
        >
          Histórico Clínico{historyCount !== null ? ` (${historyCount})` : ""}
        </button>
      </div>

      {/* 4. Active Tab Content */}
      {activeTab === "soap" && (
        <div className="space-y-5">
          {/* Signed immutability banner */}
          {isSigned && record !== null && (
            <div className="rounded-2xl border border-emerald-300 bg-emerald-50 p-4 text-emerald-950">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex rounded-full bg-emerald-700 px-2.5 py-0.5 text-xs font-bold text-white">
                      Assinado
                    </span>
                    <span className="text-sm font-bold">
                      Prontuário Imutável (CFM)
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-emerald-900">
                    Assinado por <strong>{record.professional.fullName}</strong> (
                    {record.professional.councilType} {record.professional.councilNumber}/
                    {record.professional.councilUf}) em{" "}
                    {formatDateTimeBahia(record.signedAt)}. Alterações diretas estão bloqueadas;
                    registre complementações na seção de Adendos abaixo.
                  </p>
                </div>

                {record.contentHash !== null && (
                  <div
                    title={`SHA-256 completo: ${record.contentHash}`}
                    className="rounded-lg border border-emerald-300 bg-white px-3 py-1.5 font-mono text-xs text-emerald-900"
                  >
                    SHA-256: {record.contentHash.slice(0, 16)}…
                  </div>
                )}
              </div>
            </div>
          )}

          {isLoadingRecord ? (
            <div className="rounded-2xl border border-[#C3E7EC] bg-white p-8 text-center text-sm text-[#263547]/70">
              Carregando prontuário do atendimento...
            </div>
          ) : (
            <>
              {/* SOAP Editor */}
              <section className="rounded-2xl border border-[#C3E7EC] bg-white p-5 shadow-2xs">
                <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-[#E6F6F8] pb-3">
                  <div>
                    <h2 className="text-base font-bold text-[#263547]">
                      Evolução Clínica (SOAP)
                    </h2>
                    <p className="text-xs text-[#263547]/70">
                      {isSigned
                        ? "Visualização somente leitura do prontuário assinado."
                        : "Salve como rascunho durante a consulta e assine ao concluir."}
                    </p>
                  </div>
                  {record !== null && !isSigned && (
                    <span className="rounded-full border border-amber-300 bg-amber-50 px-3 py-0.5 text-xs font-semibold text-amber-800">
                      Rascunho • Última atualização: {formatDateTimeBahia(record.updatedAt)}
                    </span>
                  )}
                </div>

                <div className="grid gap-4 md:grid-cols-2">
                  <div>
                    <label
                      htmlFor="soap-subjective"
                      className="mb-1.5 block text-xs font-bold uppercase tracking-wide text-[#1E7A84]"
                    >
                      S — Subjetivo
                    </label>
                    <textarea
                      id="soap-subjective"
                      rows={5}
                      disabled={isSigned}
                      value={subjective}
                      onChange={(event) => {
                        setSubjective(event.target.value);
                      }}
                      placeholder="Queixa principal, história da doença atual, sintomas relatados pelo paciente..."
                      className="w-full rounded-xl border border-[#C3E7EC] px-3.5 py-2.5 text-sm text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF] disabled:bg-slate-50"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="soap-objective"
                      className="mb-1.5 block text-xs font-bold uppercase tracking-wide text-[#1E7A84]"
                    >
                      O — Objetivo
                    </label>
                    <textarea
                      id="soap-objective"
                      rows={5}
                      disabled={isSigned}
                      value={objective}
                      onChange={(event) => {
                        setObjective(event.target.value);
                      }}
                      placeholder="Achados do exame físico, sinais vitais, resultados de exames trazidos..."
                      className="w-full rounded-xl border border-[#C3E7EC] px-3.5 py-2.5 text-sm text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF] disabled:bg-slate-50"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="soap-assessment"
                      className="mb-1.5 block text-xs font-bold uppercase tracking-wide text-[#1E7A84]"
                    >
                      A — Avaliação
                    </label>
                    <textarea
                      id="soap-assessment"
                      rows={5}
                      disabled={isSigned}
                      value={assessment}
                      onChange={(event) => {
                        setAssessment(event.target.value);
                      }}
                      placeholder="Hipóteses diagnósticas, raciocínio clínico e evolução do quadro..."
                      className="w-full rounded-xl border border-[#C3E7EC] px-3.5 py-2.5 text-sm text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF] disabled:bg-slate-50"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="soap-plan"
                      className="mb-1.5 block text-xs font-bold uppercase tracking-wide text-[#1E7A84]"
                    >
                      P — Plano Terapêutico
                    </label>
                    <textarea
                      id="soap-plan"
                      rows={5}
                      disabled={isSigned}
                      value={plan}
                      onChange={(event) => {
                        setPlan(event.target.value);
                      }}
                      placeholder="Conduta, prescrições, exames solicitados, orientações e seguimento..."
                      className="w-full rounded-xl border border-[#C3E7EC] px-3.5 py-2.5 text-sm text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF] disabled:bg-slate-50"
                    />
                  </div>
                </div>

                {/* CID-10 & CIAP-2 Autocomplete */}
                <div className="mt-5 grid gap-4 border-t border-[#E6F6F8] pt-4 md:grid-cols-3">
                  <CodeAutocomplete
                    system="CID10"
                    label="CID-10 Principal"
                    placeholder="Buscar CID-10 (ex.: J30, asma, hipertensão)..."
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
                    placeholder="Buscar CIAP-2 (ex.: R97, tosse, rinite)..."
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

              {/* Lifecycle Actions */}
              {!isSigned && (
                <div className="flex flex-wrap items-center justify-end gap-3 rounded-2xl border border-[#C3E7EC] bg-white p-4 shadow-2xs">
                  <button
                    type="button"
                    disabled={isSaving || isSigning}
                    onClick={() => {
                      void saveDraft();
                    }}
                    className="rounded-xl border border-[#263547] bg-white px-5 py-2.5 text-sm font-semibold text-[#263547] transition-colors hover:bg-[#E6F6F8] disabled:opacity-60"
                  >
                    {isSaving ? "Salvando Rascunho..." : "Salvar Rascunho"}
                  </button>

                  <button
                    type="button"
                    disabled={isSaving || isSigning}
                    onClick={() => {
                      setShowSignConfirmModal(true);
                    }}
                    className="rounded-xl bg-[#1E7A84] px-5 py-2.5 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-[#17626A] disabled:opacity-60"
                  >
                    Assinar Prontuário
                  </button>
                </div>
              )}

              {/* Addendums Section (when SIGNED) */}
              {isSigned && record !== null && (
                <section className="rounded-2xl border border-[#C3E7EC] bg-white p-5 shadow-2xs">
                  <h3 className="text-base font-bold text-[#263547]">
                    Adendos ao Prontuário ({record.addendums.length})
                  </h3>
                  <p className="mt-0.5 text-xs text-[#263547]/70">
                    Adendos são anexados de forma permanente (append-only) com data/hora,
                    identificação do profissional e hash SHA-256.
                  </p>

                  {record.addendums.length > 0 && (
                    <ul className="mt-4 space-y-3">
                      {record.addendums.map((addendum) => (
                        <li
                          key={addendum.id}
                          className="rounded-xl border border-amber-200 bg-amber-50/70 p-3.5"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-xs font-bold text-amber-950">
                              Motivo: {addendum.reason}
                            </span>
                            <span className="font-mono text-[11px] text-amber-900/75">
                              SHA-256: {addendum.contentHash.slice(0, 12)}…
                            </span>
                          </div>
                          <p className="mt-1.5 whitespace-pre-wrap text-sm text-[#263547]">
                            {addendum.content}
                          </p>
                          <p className="mt-2 text-[11px] text-amber-900/80">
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
                    className="mt-4 space-y-3 rounded-xl border border-[#C3E7EC] bg-[#F4FAFB] p-4"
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
                        className="w-full rounded-lg border border-[#C3E7EC] bg-white px-3 py-2 text-sm text-[#263547]"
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
                        rows={4}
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
      )}

      {activeTab === "documents" && (
        <DocumentsPanel
          encounterId={encounter.id}
          patientId={encounter.patient.id}
          primaryCid10Code={primaryCid10Code}
          specialtyPayload={specialtyPayload}
          onCountChange={setDocumentsCount}
        />
      )}

      {activeTab === "history" && (
        <HistoryPanel
          patientId={encounter.patient.id}
          currentEncounterId={encounter.id}
          onCountChange={setHistoryCount}
        />
      )}

      {/* CFM Immutability Confirmation Modal */}
      {showSignConfirmModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="sign-confirm-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#263547]/60 p-4 backdrop-blur-xs"
        >
          <div className="w-full max-w-md rounded-2xl border border-[#C3E7EC] bg-white p-6 shadow-xl">
            <h3 id="sign-confirm-title" className="text-lg font-bold text-[#263547]">
              Confirmar Assinatura do Prontuário
            </h3>
            <p className="mt-2 text-sm text-[#263547]/85">
              Em conformidade com as normas do <strong>Conselho Federal de Medicina (CFM)</strong>,
              após a assinatura eletrônica este prontuário torna-se <strong>imutável</strong> e
              recebe um selo criptográfico <strong>SHA-256</strong>.
            </p>
            <p className="mt-2 text-xs text-slate-600">
              Não será possível editar ou excluir o conteúdo original. Qualquer correção ou
              complementação futura deverá ser registrada como um <strong>Adendo</strong>.
            </p>

            <div className="mt-5 flex justify-end gap-2.5">
              <button
                type="button"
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
          </div>
        </div>
      )}
    </div>
  );
}
