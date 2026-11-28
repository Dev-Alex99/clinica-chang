"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { z } from "zod";
import type { BiologicalSex, EncounterPriority, EncounterStatus } from "@/db/schema/enums";
import type { CouncilType } from "@/lib/auth/roles";

const BAHIA_TIMEZONE = "America/Bahia";

const psychologyAddendumDtoSchema = z.object({
  id: z.string().uuid(),
  psychologyRecordId: z.string().uuid(),
  psychologistId: z.string().uuid(),
  content: z.string(),
  reason: z.string().nullable(),
  contentHash: z.string(),
  createdAt: z.string(),
});

const psychologyContentDtoSchema = z.object({
  schemaVersion: z.literal(1),
  sessionNumber: z.number().int().nullable().optional(),
  demandOrComplaint: z.string(),
  sessionEvolution: z.string(),
  therapeuticPlan: z.string().nullable().optional(),
  interventions: z.string().nullable().optional(),
  riskAssessment: z.string().nullable().optional(),
  nextSessionFocus: z.string().nullable().optional(),
});

const psychologyRecordDtoSchema = z.object({
  id: z.string().uuid(),
  encounterId: z.string().uuid(),
  patientId: z.string().uuid(),
  psychologistId: z.string().uuid(),
  sessionNumber: z.number().int().nullable(),
  content: psychologyContentDtoSchema,
  multidisciplinarySummary: z.string().nullable(),
  status: z.enum(["DRAFT", "SIGNED"]),
  signedAt: z.string().nullable(),
  contentHash: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  addendums: z.array(psychologyAddendumDtoSchema),
});

type PsychologyRecordDto = z.infer<typeof psychologyRecordDtoSchema>;

const psychologyRecordsListResponseSchema = z.object({
  data: z.array(psychologyRecordDtoSchema),
});

const singlePsychologyRecordResponseSchema = z.object({
  data: psychologyRecordDtoSchema,
});

const singleAddendumResponseSchema = z.object({
  data: psychologyAddendumDtoSchema,
});

const documentPayloadDtoSchema = z.object({
  schemaVersion: z.literal(1),
  title: z.string().optional(),
  body: z.string(),
  observations: z.string().optional(),
  releasedForReception: z.boolean().optional(),
});

const clinicalDocumentDtoSchema = z.object({
  id: z.string().uuid(),
  encounterId: z.string().uuid(),
  patientId: z.string().uuid(),
  professionalId: z.string().uuid(),
  documentType: z.string(),
  verificationCode: z.string(),
  issuedAt: z.string(),
  payload: documentPayloadDtoSchema,
});

type ClinicalDocumentDto = z.infer<typeof clinicalDocumentDtoSchema>;

const documentsListResponseSchema = z.object({
  data: z.array(clinicalDocumentDtoSchema),
});

const createdDocumentResponseSchema = z.object({
  data: clinicalDocumentDtoSchema,
});

const transitionResponseSchema = z.object({
  data: z.object({
    id: z.string().uuid(),
    status: z.enum(["WAITING", "CALLED", "IN_PROGRESS", "FINISHED", "CANCELLED", "NO_SHOW"]),
    version: z.number().int().positive(),
    startedAt: z.string().nullable().optional(),
    finishedAt: z.string().nullable().optional(),
  }),
});

const apiErrorSchema = z.object({
  error: z
    .object({
      code: z.string().optional(),
      message: z.string().optional(),
    })
    .optional(),
  detail: z.string().optional(),
});

export interface PsychologyEncounterWorkspaceProps {
  readonly actor: {
    readonly councilType: CouncilType | null;
    readonly councilNumber: string | null;
  };
  readonly encounter: {
    readonly id: string;
    readonly status: EncounterStatus;
    readonly version: number;
    readonly queueNumber: string;
    readonly priorityLevel: EncounterPriority;
    readonly checkedInAt: string;
    readonly startedAt: string | null;
    readonly finishedAt: string | null;
    readonly roomCode: string;
    readonly roomName: string;
    readonly specialtyName: string;
  };
  readonly patient: {
    readonly id: string;
    readonly fullName: string;
    readonly socialName: string | null;
    readonly birthDate: string;
    readonly cpfFormatted: string | null;
    readonly biologicalSex: BiologicalSex;
    readonly phone: string;
  };
}

interface SessionFormState {
  sessionNumber: string;
  demandOrComplaint: string;
  sessionEvolution: string;
  therapeuticPlan: string;
  interventions: string;
  riskAssessment: string;
  nextSessionFocus: string;
  multidisciplinarySummary: string;
}

interface FeedbackBanner {
  readonly kind: "success" | "error" | "info";
  readonly message: string;
}

const ENCOUNTER_STATUS_LABELS: Readonly<Record<EncounterStatus, string>> = {
  WAITING: "Aguardando",
  CALLED: "Chamado",
  IN_PROGRESS: "Em Atendimento",
  FINISHED: "Finalizado",
  CANCELLED: "Cancelado",
  NO_SHOW: "Não Compareceu",
};

const BIOLOGICAL_SEX_LABELS: Readonly<Record<BiologicalSex, string>> = {
  FEMALE: "Feminino",
  MALE: "Masculino",
  INTERSEX: "Intersexo",
  UNKNOWN: "Não informado",
};

function formatDateTimeBahia(isoString: string | null): string {
  if (isoString === null) {
    return "—";
  }
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return "—";
  }
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: BAHIA_TIMEZONE,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

function formatDateOnlyPtBr(dateStr: string): string {
  const parts = dateStr.split("-");
  if (parts.length !== 3) {
    return dateStr;
  }
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

function calculateAgeYears(birthDateStr: string): number | null {
  const parts = birthDateStr.split("-");
  if (parts.length !== 3) {
    return null;
  }
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  const day = Number(parts[2]);
  if (Number.isNaN(year) || Number.isNaN(month) || Number.isNaN(day)) {
    return null;
  }
  const today = new Date();
  let age = today.getFullYear() - year;
  const monthDiff = today.getMonth() + 1 - month;
  if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < day)) {
    age -= 1;
  }
  return age >= 0 ? age : null;
}

function extractApiErrorMessage(payload: unknown, fallback: string): string {
  const parsed = apiErrorSchema.safeParse(payload);
  if (!parsed.success) {
    return fallback;
  }
  if (parsed.data.error?.message !== undefined && parsed.data.error.message.length > 0) {
    return parsed.data.error.message;
  }
  if (parsed.data.detail !== undefined && parsed.data.detail.length > 0) {
    return parsed.data.detail;
  }
  return fallback;
}

function buildEmptyForm(suggestedSessionNumber: number | null): SessionFormState {
  return {
    sessionNumber: suggestedSessionNumber !== null ? String(suggestedSessionNumber) : "",
    demandOrComplaint: "",
    sessionEvolution: "",
    therapeuticPlan: "",
    interventions: "",
    riskAssessment: "",
    nextSessionFocus: "",
    multidisciplinarySummary: "",
  };
}

function populateFormFromRecord(record: PsychologyRecordDto): SessionFormState {
  return {
    sessionNumber:
      record.sessionNumber !== null ? String(record.sessionNumber) : "",
    demandOrComplaint: record.content.demandOrComplaint,
    sessionEvolution: record.content.sessionEvolution,
    therapeuticPlan: record.content.therapeuticPlan ?? "",
    interventions: record.content.interventions ?? "",
    riskAssessment: record.content.riskAssessment ?? "",
    nextSessionFocus: record.content.nextSessionFocus ?? "",
    multidisciplinarySummary: record.multidisciplinarySummary ?? "",
  };
}

function parseOptionalSessionNumber(raw: string): number | null | "INVALID" {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return null;
  }
  const parsed = Number(trimmed);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 10000) {
    return "INVALID";
  }
  return parsed;
}

export function PsychologyEncounterWorkspace({
  actor,
  encounter: initialEncounter,
  patient,
}: PsychologyEncounterWorkspaceProps) {
  const [encounterStatus, setEncounterStatus] = useState<EncounterStatus>(initialEncounter.status);
  const [encounterVersion, setEncounterVersion] = useState<number>(initialEncounter.version);
  const [isTransitioning, setIsTransitioning] = useState(false);

  const [records, setRecords] = useState<readonly PsychologyRecordDto[]>([]);
  const [documents, setDocuments] = useState<readonly ClinicalDocumentDto[]>([]);
  const [isLoadingData, setIsLoadingData] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [form, setForm] = useState<SessionFormState>(() => buildEmptyForm(1));
  const [isSaving, setIsSaving] = useState(false);
  const [isSigning, setIsSigning] = useState(false);
  const [showSignConfirm, setShowSignConfirm] = useState(false);
  const [feedback, setFeedback] = useState<FeedbackBanner | null>(null);

  const [addendumContent, setAddendumContent] = useState("");
  const [addendumReason, setAddendumReason] = useState("");
  const [isSubmittingAddendum, setIsSubmittingAddendum] = useState(false);

  const [declarationTitle, setDeclarationTitle] = useState("Declaração Psicológica");
  const [declarationBody, setDeclarationBody] = useState("");
  const [declarationObservations, setDeclarationObservations] = useState("");
  const [isIssuingDocument, setIsIssuingDocument] = useState(false);
  const [documentFeedback, setDocumentFeedback] = useState<FeedbackBanner | null>(null);

  const [expandedHistoryId, setExpandedHistoryId] = useState<string | null>(null);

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
  const patientAge = calculateAgeYears(patient.birthDate);

  const loadWorkspaceData = useCallback(async () => {
    setIsLoadingData(true);
    setLoadError(null);

    try {
      const [recordsRes, docsRes] = await Promise.all([
        fetch(`/api/v1/patients/${patient.id}/psychology-records`, {
          method: "GET",
          credentials: "same-origin",
          cache: "no-store",
        }),
        fetch(`/api/v1/documents?encounterId=${encodeURIComponent(initialEncounter.id)}`, {
          method: "GET",
          credentials: "same-origin",
          cache: "no-store",
        }),
      ]);

      const recordsJson: unknown = await recordsRes.json();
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
        setForm(populateFormFromRecord(matchingRecord));
      } else {
        const maxSession = parsedRecords.data.reduce<number>((acc, item) => {
          const num = item.sessionNumber ?? 0;
          return num > acc ? num : acc;
        }, 0);
        setForm(buildEmptyForm(maxSession + 1));
      }

      if (docsRes.ok) {
        const docsJson: unknown = await docsRes.json();
        const parsedDocs = documentsListResponseSchema.safeParse(docsJson);
        if (parsedDocs.success) {
          setDocuments(parsedDocs.data.data);
        }
      }
    } catch (error: unknown) {
      setLoadError(
        error instanceof Error
          ? error.message
          : "Erro ao carregar os dados sigilosos do atendimento.",
      );
    } finally {
      setIsLoadingData(false);
    }
  }, [initialEncounter.id, patient.id]);

  useEffect(() => {
    void loadWorkspaceData();
  }, [loadWorkspaceData]);

  async function saveDraftInternal(): Promise<PsychologyRecordDto | null> {
    const parsedSessionNumber = parseOptionalSessionNumber(form.sessionNumber);
    if (parsedSessionNumber === "INVALID") {
      setFeedback({
        kind: "error",
        message: "Número da sessão deve ser um inteiro entre 1 e 10000.",
      });
      return null;
    }

    const demand = form.demandOrComplaint.trim();
    const evolution = form.sessionEvolution.trim();
    if (demand.length === 0 || evolution.length === 0) {
      setFeedback({
        kind: "error",
        message: "Preencha os campos obrigatórios: Demanda / Queixa e Evolução da Sessão.",
      });
      return null;
    }

    const contentPayload = {
      schemaVersion: 1 as const,
      sessionNumber: parsedSessionNumber,
      demandOrComplaint: demand,
      sessionEvolution: evolution,
      therapeuticPlan: form.therapeuticPlan.trim().length > 0 ? form.therapeuticPlan.trim() : null,
      interventions: form.interventions.trim().length > 0 ? form.interventions.trim() : null,
      riskAssessment: form.riskAssessment.trim().length > 0 ? form.riskAssessment.trim() : null,
      nextSessionFocus:
        form.nextSessionFocus.trim().length > 0 ? form.nextSessionFocus.trim() : null,
    };

    const summaryValue =
      form.multidisciplinarySummary.trim().length > 0
        ? form.multidisciplinarySummary.trim()
        : null;

    setIsSaving(true);
    setFeedback(null);

    try {
      const response =
        currentRecord === null
          ? await fetch(`/api/v1/patients/${patient.id}/psychology-records`, {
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
          : await fetch(`/api/v1/psychology-records/${currentRecord.id}`, {
              method: "PATCH",
              credentials: "same-origin",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                sessionNumber: parsedSessionNumber,
                content: contentPayload,
                multidisciplinarySummary: summaryValue,
              }),
            });

      const responseJson: unknown = await response.json();
      if (!response.ok) {
        setFeedback({
          kind: "error",
          message: extractApiErrorMessage(
            responseJson,
            "Não foi possível salvar o rascunho psicológico.",
          ),
        });
        return null;
      }

      const parsed = singlePsychologyRecordResponseSchema.parse(responseJson);
      setRecords((prev) => {
        const exists = prev.some((item) => item.id === parsed.data.id);
        if (exists) {
          return prev.map((item) => (item.id === parsed.data.id ? parsed.data : item));
        }
        return [parsed.data, ...prev];
      });
      setForm(populateFormFromRecord(parsed.data));
      setFeedback({
        kind: "success",
        message: "Rascunho criptografado (AES-256-GCM) salvo com sucesso.",
      });
      return parsed.data;
    } catch {
      setFeedback({
        kind: "error",
        message: "Erro de comunicação ao salvar o rascunho psicológico.",
      });
      return null;
    } finally {
      setIsSaving(false);
    }
  }

  async function handleSaveDraft(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (isSigned || isSaving || isSigning) {
      return;
    }
    await saveDraftInternal();
  }

  async function handleConfirmSign(): Promise<void> {
    if (isSigned || isSigning || isSaving) {
      return;
    }

    const saved = await saveDraftInternal();
    if (saved === null) {
      setShowSignConfirm(false);
      return;
    }

    setIsSigning(true);
    setFeedback(null);

    try {
      const response = await fetch(`/api/v1/psychology-records/${saved.id}/sign`, {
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
        return;
      }

      const parsed = singlePsychologyRecordResponseSchema.parse(responseJson);
      setRecords((prev) =>
        prev.map((item) => (item.id === parsed.data.id ? parsed.data : item)),
      );
      setShowSignConfirm(false);
      setFeedback({
        kind: "success",
        message:
          "Registro psicológico assinado e selado com SHA-256. A partir de agora o documento é imutável.",
      });
    } catch {
      setFeedback({
        kind: "error",
        message: "Erro de comunicação ao assinar o registro psicológico.",
      });
    } finally {
      setIsSigning(false);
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
      const response = await fetch(`/api/v1/psychology-records/${currentRecord.id}/addendums`, {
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
        message: "Adendo sigiloso registrado e criptografado com sucesso.",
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

  async function handleTransitionEncounter(targetStatus: "IN_PROGRESS" | "FINISHED"): Promise<void> {
    if (isTransitioning) {
      return;
    }

    setIsTransitioning(true);
    setFeedback(null);

    try {
      const response = await fetch(`/api/v1/encounters/${initialEncounter.id}/transition`, {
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

  function handlePrefillDeclarationTemplate(): void {
    const todayFormatted = new Intl.DateTimeFormat("pt-BR", {
      timeZone: BAHIA_TIMEZONE,
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    }).format(new Date());

    setDeclarationTitle("Declaração Psicológica de Comparecimento");
    setDeclarationBody(
      `Declaro, para os devidos fins, que ${patientDisplayName} compareceu a atendimento psicológico clínico nesta unidade (Clínica Chang) na data de ${todayFormatted}, permanecendo sob acompanhamento profissional.`,
    );
  }

  async function handleIssueDeclaration(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (isIssuingDocument) {
      return;
    }

    const trimmedBody = declarationBody.trim();
    if (trimmedBody.length === 0) {
      setDocumentFeedback({
        kind: "error",
        message: "Informe o texto da Declaração Psicológica antes de emitir o PDF.",
      });
      return;
    }

    setIsIssuingDocument(true);
    setDocumentFeedback(null);

    try {
      const response = await fetch("/api/v1/documents", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          encounterId: initialEncounter.id,
          patientId: patient.id,
          documentType: "PSYCHOLOGY_DECLARATION",
          title: declarationTitle.trim().length > 0 ? declarationTitle.trim() : undefined,
          body: trimmedBody,
          observations:
            declarationObservations.trim().length > 0
              ? declarationObservations.trim()
              : undefined,
          releasedForReception: false,
        }),
      });

      const responseJson: unknown = await response.json();
      if (!response.ok) {
        setDocumentFeedback({
          kind: "error",
          message: extractApiErrorMessage(
            responseJson,
            "Não foi possível emitir a Declaração Psicológica.",
          ),
        });
        return;
      }

      const parsed = createdDocumentResponseSchema.parse(responseJson);
      setDocuments((prev) => [parsed.data, ...prev]);
      setDeclarationBody("");
      setDeclarationObservations("");
      setDocumentFeedback({
        kind: "success",
        message: `Declaração Psicológica emitida (código ${parsed.data.verificationCode}). Clique em "Abrir PDF" para visualizar ou imprimir.`,
      });
    } catch {
      setDocumentFeedback({
        kind: "error",
        message: "Erro de comunicação ao emitir a Declaração Psicológica.",
      });
    } finally {
      setIsIssuingDocument(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* CFP / CRP Confidentiality Banner */}
      <section
        aria-label="Aviso de sigilo psicológico CFP e CRP"
        className="overflow-hidden rounded-2xl border border-[#263547]/20 bg-[#263547] text-white shadow-sm"
      >
        <div className="h-1.5 w-full bg-gradient-to-r from-[#9ED8DF] via-[#1E7A84] to-[#9ED8DF]" />
        <div className="flex flex-col gap-4 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3.5">
            <div className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#9ED8DF]/15 text-[#9ED8DF] ring-1 ring-[#9ED8DF]/40">
              <svg
                aria-hidden="true"
                className="h-5 w-5"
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
            </div>
            <div>
              <p className="text-sm font-bold tracking-tight text-white sm:text-base">
                Prontuário Psicológico Sigiloso • Acesso exclusivo CRP • Criptografia AES-256-GCM
              </p>
              <p className="mt-1 text-xs text-[#E6F6F8]/90">
                Resolução CFP nº 01/2009 e LGPD: conteúdo segregado em banco e criptografado em
                repouso. Inacessível a médicos, recepção e administração.
              </p>
            </div>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <span className="inline-flex items-center rounded-full border border-[#9ED8DF]/40 bg-[#1E7A84]/40 px-3 py-1 text-xs font-semibold text-[#E6F6F8]">
              {actor.councilType ?? "CRP"} {actor.councilNumber ?? "Ativo"}
            </span>
            <span className="inline-flex items-center rounded-full border border-[#9ED8DF]/30 bg-white/10 px-3 py-1 text-xs font-medium text-[#9ED8DF]">
              Auditoria Atômica Ativa
            </span>
          </div>
        </div>
      </section>

      {/* Top Navigation & Encounter Action Bar */}
      <div className="flex flex-col gap-4 rounded-2xl border border-[var(--brand-aqua-border)] bg-white p-5 shadow-xs lg:flex-row lg:items-center lg:justify-between">
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-3">
            <Link
              href="/atendimento"
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--brand-aqua-border)] bg-[#E6F6F8] px-3 py-1.5 text-xs font-semibold text-[#1E7A84] transition-colors hover:bg-[#9ED8DF]/40 hover:text-[#263547]"
            >
              ← Voltar para Minha Fila
            </Link>
            <span className="inline-flex items-center rounded-full bg-[#263547] px-2.5 py-0.5 text-xs font-semibold text-white">
              Senha {initialEncounter.queueNumber}
            </span>
            <span className="inline-flex items-center rounded-full border border-[var(--brand-aqua-border)] bg-[#F4FAFB] px-2.5 py-0.5 text-xs font-semibold text-[#263547]">
              {initialEncounter.roomCode} • {initialEncounter.roomName}
            </span>
            <span
              className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                encounterStatus === "FINISHED"
                  ? "bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200"
                  : encounterStatus === "IN_PROGRESS"
                    ? "bg-[#E6F6F8] text-[#1E7A84] ring-1 ring-[#9ED8DF]"
                    : "bg-amber-50 text-amber-800 ring-1 ring-amber-200"
              }`}
            >
              {ENCOUNTER_STATUS_LABELS[encounterStatus]}
            </span>
          </div>

          <div>
            <h1 className="text-xl font-bold tracking-tight text-[#263547]">
              {patientDisplayName}
              {patient.socialName !== null && patient.socialName !== patient.fullName && (
                <span className="ml-2 text-sm font-normal text-slate-500">
                  (Registro civil: {patient.fullName})
                </span>
              )}
            </h1>
            <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
              <span>
                <strong>Nascimento:</strong> {formatDateOnlyPtBr(patient.birthDate)}
                {patientAge !== null ? ` (${patientAge} anos)` : ""}
              </span>
              <span>
                <strong>Sexo biológico:</strong> {BIOLOGICAL_SEX_LABELS[patient.biologicalSex]}
              </span>
              {patient.cpfFormatted !== null && (
                <span>
                  <strong>CPF:</strong> {patient.cpfFormatted}
                </span>
              )}
              <span>
                <strong>Especialidade:</strong> {initialEncounter.specialtyName}
              </span>
              <span>
                <strong>Check-in:</strong> {formatDateTimeBahia(initialEncounter.checkedInAt)}
              </span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {encounterStatus === "CALLED" && (
            <button
              type="button"
              onClick={() => {
                void handleTransitionEncounter("IN_PROGRESS");
              }}
              disabled={isTransitioning}
              className="inline-flex min-h-10 items-center justify-center rounded-lg bg-[#1E7A84] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#176169] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isTransitioning ? "Atualizando..." : "Iniciar Atendimento"}
            </button>
          )}

          {encounterStatus !== "FINISHED" &&
            encounterStatus !== "CANCELLED" &&
            encounterStatus !== "NO_SHOW" && (
              <button
                type="button"
                onClick={() => {
                  void handleTransitionEncounter("FINISHED");
                }}
                disabled={isTransitioning || encounterStatus === "WAITING"}
                className="inline-flex min-h-10 items-center justify-center rounded-lg bg-[#263547] px-4 py-2 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-[#1B2735] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isTransitioning ? "Finalizando..." : "Finalizar Atendimento"}
              </button>
            )}
        </div>
      </div>

      {/* Feedback Banner */}
      {feedback !== null && (
        <div
          role="status"
          className={`rounded-xl border px-4 py-3 text-sm font-medium ${
            feedback.kind === "success"
              ? "border-emerald-200 bg-emerald-50 text-emerald-900"
              : feedback.kind === "error"
                ? "border-rose-200 bg-rose-50 text-rose-900"
                : "border-[var(--brand-aqua-border)] bg-[#E6F6F8] text-[#263547]"
          }`}
        >
          {feedback.message}
        </div>
      )}

      {loadError !== null && (
        <div
          role="alert"
          className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900"
        >
          <p className="font-semibold">Erro ao carregar prontuário psicológico</p>
          <p className="mt-1">{loadError}</p>
        </div>
      )}

      {/* Main 2-column Workspace */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left Column: Session Editor + Addendums */}
        <div className="space-y-6 lg:col-span-8">
          <section className="rounded-2xl border border-[var(--brand-aqua-border)] bg-white p-6 shadow-xs">
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
              <div>
                <h2 className="text-lg font-bold text-[#263547]">
                  Registro da Sessão Psicológica
                </h2>
                <p className="text-xs text-slate-500">
                  Notas clínicas criptografadas em repouso. Somente o psicólogo responsável (CRP)
                  pode descriptografar e visualizar este conteúdo.
                </p>
              </div>
              <div className="flex items-center gap-2">
                {currentRecord === null ? (
                  <span className="inline-flex items-center rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700">
                    Novo Registro
                  </span>
                ) : currentRecord.status === "SIGNED" ? (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-800 ring-1 ring-emerald-200">
                    Assinado e Imutável • {formatDateTimeBahia(currentRecord.signedAt)}
                  </span>
                ) : (
                  <span className="inline-flex items-center rounded-full bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-800 ring-1 ring-amber-200">
                    Rascunho Salvo
                  </span>
                )}
              </div>
            </div>

            {isLoadingData ? (
              <div className="space-y-3 py-6">
                <div className="h-4 w-1/3 animate-pulse rounded bg-slate-200" />
                <div className="h-24 w-full animate-pulse rounded bg-slate-100" />
                <div className="h-32 w-full animate-pulse rounded bg-slate-100" />
              </div>
            ) : (
              <form
                onSubmit={(event) => {
                  void handleSaveDraft(event);
                }}
                className="space-y-5"
              >
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
                  <div className="sm:col-span-1">
                    <label
                      htmlFor="sessionNumber"
                      className="block text-xs font-semibold text-[#263547]"
                    >
                      Número da Sessão
                    </label>
                    <input
                      id="sessionNumber"
                      type="number"
                      min={1}
                      max={10000}
                      disabled={isSigned}
                      value={form.sessionNumber}
                      onChange={(e) =>
                        setForm((prev) => ({ ...prev, sessionNumber: e.target.value }))
                      }
                      placeholder="Ex.: 1"
                      className="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]/60 disabled:bg-slate-50 disabled:text-slate-600"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <label
                      htmlFor="demandOrComplaint"
                      className="block text-xs font-semibold text-[#263547]"
                    >
                      Demanda / Queixa <span className="text-rose-600">*</span>
                    </label>
                    <textarea
                      id="demandOrComplaint"
                      rows={2}
                      required
                      disabled={isSigned}
                      value={form.demandOrComplaint}
                      onChange={(e) =>
                        setForm((prev) => ({ ...prev, demandOrComplaint: e.target.value }))
                      }
                      placeholder="Descreva a demanda apresentada pelo paciente nesta sessão..."
                      className="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]/60 disabled:bg-slate-50 disabled:text-slate-600"
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="sessionEvolution"
                    className="block text-xs font-semibold text-[#263547]"
                  >
                    Evolução da Sessão <span className="text-rose-600">*</span>
                  </label>
                  <textarea
                    id="sessionEvolution"
                    rows={5}
                    required
                    disabled={isSigned}
                    value={form.sessionEvolution}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, sessionEvolution: e.target.value }))
                    }
                    placeholder="Registre o desenvolvimento clínico, observações comportamentais e evolução terapêutica..."
                    className="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]/60 disabled:bg-slate-50 disabled:text-slate-600"
                  />
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="therapeuticPlan"
                      className="block text-xs font-semibold text-[#263547]"
                    >
                      Plano Terapêutico
                    </label>
                    <textarea
                      id="therapeuticPlan"
                      rows={3}
                      disabled={isSigned}
                      value={form.therapeuticPlan}
                      onChange={(e) =>
                        setForm((prev) => ({ ...prev, therapeuticPlan: e.target.value }))
                      }
                      placeholder="Objetivos e diretrizes do acompanhamento..."
                      className="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]/60 disabled:bg-slate-50 disabled:text-slate-600"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="interventions"
                      className="block text-xs font-semibold text-[#263547]"
                    >
                      Intervenções
                    </label>
                    <textarea
                      id="interventions"
                      rows={3}
                      disabled={isSigned}
                      value={form.interventions}
                      onChange={(e) =>
                        setForm((prev) => ({ ...prev, interventions: e.target.value }))
                      }
                      placeholder="Técnicas, manejos e intervenções realizadas..."
                      className="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]/60 disabled:bg-slate-50 disabled:text-slate-600"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="riskAssessment"
                      className="block text-xs font-semibold text-[#263547]"
                    >
                      Avaliação de Risco
                    </label>
                    <textarea
                      id="riskAssessment"
                      rows={3}
                      disabled={isSigned}
                      value={form.riskAssessment}
                      onChange={(e) =>
                        setForm((prev) => ({ ...prev, riskAssessment: e.target.value }))
                      }
                      placeholder="Fatores de proteção, sinais de alerta ou ausência de risco agudo..."
                      className="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]/60 disabled:bg-slate-50 disabled:text-slate-600"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="nextSessionFocus"
                      className="block text-xs font-semibold text-[#263547]"
                    >
                      Foco da Próxima Sessão
                    </label>
                    <textarea
                      id="nextSessionFocus"
                      rows={3}
                      disabled={isSigned}
                      value={form.nextSessionFocus}
                      onChange={(e) =>
                        setForm((prev) => ({ ...prev, nextSessionFocus: e.target.value }))
                      }
                      placeholder="Tópicos e encaminhamentos planejados para o próximo encontro..."
                      className="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]/60 disabled:bg-slate-50 disabled:text-slate-600"
                    />
                  </div>
                </div>

                {/* Clearly separated optional Multidisciplinary Summary */}
                <div className="rounded-xl border border-dashed border-[#1E7A84]/50 bg-[#E6F6F8]/60 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label
                      htmlFor="multidisciplinarySummary"
                      className="text-xs font-bold uppercase tracking-wide text-[#1E7A84]"
                    >
                      Síntese Multiprofissional (Opcional)
                    </label>
                    <span className="rounded-full bg-white px-2.5 py-0.5 text-[11px] font-semibold text-[#263547] ring-1 ring-[#C3E7EC]">
                      Art. 1º • Resolução CFP nº 01/2009
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-[#263547]/80">
                    Orientação de sigilo CFP: preencha este campo apenas se houver informação
                    estritamente necessária à continuidade do cuidado multiprofissional. Nunca
                    transcreva relatos íntimos ou conteúdos sigilosos da sessão neste quadro.
                  </p>
                  <textarea
                    id="multidisciplinarySummary"
                    rows={3}
                    disabled={isSigned}
                    value={form.multidisciplinarySummary}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        multidisciplinarySummary: e.target.value,
                      }))
                    }
                    placeholder="Opcional: breve síntese técnica estritamente necessária (deixe em branco para manter 100% restrito)..."
                    className="mt-2.5 block w-full rounded-lg border border-[#C3E7EC] bg-white px-3 py-2 text-sm text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]/60 disabled:bg-slate-50 disabled:text-slate-600"
                  />
                </div>

                {/* Signed Hash Metadata */}
                {isSigned && currentRecord !== null && currentRecord.contentHash !== null && (
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-3 text-xs text-emerald-900">
                    <p className="font-semibold">
                      Registro selado em {formatDateTimeBahia(currentRecord.signedAt)} (Horário da
                      Bahia)
                    </p>
                    <p className="mt-1 font-mono text-[11px] break-all text-emerald-800">
                      SHA-256: {currentRecord.contentHash}
                    </p>
                  </div>
                )}

                {/* Draft / Sign Controls */}
                {!isSigned && (
                  <div className="space-y-3 border-t border-slate-100 pt-4">
                    {showSignConfirm && (
                      <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
                        <p className="font-bold">Confirmar Assinatura Permanente?</p>
                        <p className="mt-1 text-xs leading-relaxed">
                          Ao assinar este registro psicológico, o conteúdo será selado com hash
                          criptográfico SHA-256 e se tornará permanentemente imutável no banco de
                          dados. Complementações futuras só poderão ser registradas por meio de
                          Adendo Sigiloso.
                        </p>
                        <div className="mt-3 flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              void handleConfirmSign();
                            }}
                            disabled={isSigning || isSaving}
                            className="inline-flex min-h-9 items-center rounded-lg bg-[#263547] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#1B2735] disabled:opacity-60"
                          >
                            {isSigning ? "Assinando..." : "Confirmar e Assinar Registro"}
                          </button>
                          <button
                            type="button"
                            onClick={() => setShowSignConfirm(false)}
                            disabled={isSigning}
                            className="inline-flex min-h-9 items-center rounded-lg border border-amber-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-amber-950 hover:bg-amber-100"
                          >
                            Cancelar
                          </button>
                        </div>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-end gap-3">
                      <button
                        type="submit"
                        disabled={isSaving || isSigning}
                        className="inline-flex min-h-10 items-center rounded-lg border border-[var(--brand-aqua-border)] bg-[#E6F6F8] px-4 py-2 text-sm font-semibold text-[#1E7A84] transition-colors hover:bg-[#9ED8DF]/40 hover:text-[#263547] disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        {isSaving ? "Salvando..." : "Salvar Rascunho"}
                      </button>

                      <button
                        type="button"
                        onClick={() => setShowSignConfirm(true)}
                        disabled={isSaving || isSigning || showSignConfirm}
                        className="inline-flex min-h-10 items-center rounded-lg bg-[#263547] px-4 py-2 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-[#1B2735] disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        Assinar Registro
                      </button>
                    </div>
                  </div>
                )}
              </form>
            )}
          </section>

          {/* Confidential Addendums Section (only when SIGNED) */}
          {isSigned && currentRecord !== null && (
            <section className="rounded-2xl border border-[var(--brand-aqua-border)] bg-white p-6 shadow-xs">
              <h2 className="text-base font-bold text-[#263547]">
                Adendos Sigilosos ({currentRecord.addendums.length})
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Complementações imutáveis vinculadas ao registro assinado, também criptografadas
                com AES-256-GCM.
              </p>

              {currentRecord.addendums.length > 0 && (
                <ul className="mt-4 space-y-3">
                  {currentRecord.addendums.map((addendum) => (
                    <li
                      key={addendum.id}
                      className="rounded-xl border border-slate-200 bg-[#F4FAFB] p-4"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                        <span className="font-semibold text-[#1E7A84]">
                          {formatDateTimeBahia(addendum.createdAt)}
                        </span>
                        <span className="font-mono text-[11px]">
                          SHA-256: {addendum.contentHash.slice(0, 16)}…
                        </span>
                      </div>
                      {addendum.reason !== null && (
                        <p className="mt-1.5 text-xs font-semibold text-[#263547]">
                          Motivo: {addendum.reason}
                        </p>
                      )}
                      <p className="mt-1.5 whitespace-pre-wrap text-sm text-[#263547]">
                        {addendum.content}
                      </p>
                    </li>
                  ))}
                </ul>
              )}

              <form
                onSubmit={(event) => {
                  void handleAddAddendum(event);
                }}
                className="mt-5 space-y-3 border-t border-slate-100 pt-4"
              >
                <h3 className="text-sm font-semibold text-[#263547]">
                  Adicionar Adendo Sigiloso
                </h3>
                <div>
                  <label
                    htmlFor="addendumReason"
                    className="block text-xs font-semibold text-[#263547]"
                  >
                    Motivo do Adendo (opcional)
                  </label>
                  <input
                    id="addendumReason"
                    type="text"
                    value={addendumReason}
                    onChange={(e) => setAddendumReason(e.target.value)}
                    placeholder="Ex.: Complementação pós-sessão ou contato com familiar autorizado"
                    className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]/60"
                  />
                </div>
                <div>
                  <label
                    htmlFor="addendumContent"
                    className="block text-xs font-semibold text-[#263547]"
                  >
                    Conteúdo do Adendo <span className="text-rose-600">*</span>
                  </label>
                  <textarea
                    id="addendumContent"
                    rows={3}
                    required
                    value={addendumContent}
                    onChange={(e) => setAddendumContent(e.target.value)}
                    placeholder="Escreva a complementação sigilosa..."
                    className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]/60"
                  />
                </div>
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={isSubmittingAddendum}
                    className="inline-flex min-h-10 items-center rounded-lg bg-[#1E7A84] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#176169] disabled:opacity-60"
                  >
                    {isSubmittingAddendum ? "Registrando..." : "Adicionar Adendo Sigiloso"}
                  </button>
                </div>
              </form>
            </section>
          )}
        </div>

        {/* Right Column: Declaração Psicológica (PDF) + Previous Sessions */}
        <div className="space-y-6 lg:col-span-4">
          {/* Declaração Psicológica Quick Issuer */}
          <section className="rounded-2xl border border-[var(--brand-aqua-border)] bg-white p-5 shadow-xs">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="text-base font-bold text-[#263547]">
                  Declaração Psicológica (PDF)
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Emissão rápida com código verificador e assinatura CRP. Nunca liberada à recepção.
                </p>
              </div>
              <button
                type="button"
                onClick={handlePrefillDeclarationTemplate}
                className="shrink-0 rounded-lg border border-[var(--brand-aqua-border)] bg-[#E6F6F8] px-2.5 py-1 text-[11px] font-semibold text-[#1E7A84] hover:bg-[#9ED8DF]/40"
              >
                Usar Modelo
              </button>
            </div>

            {documentFeedback !== null && (
              <div
                role="status"
                className={`mt-3 rounded-lg border px-3 py-2 text-xs font-medium ${
                  documentFeedback.kind === "success"
                    ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                    : "border-rose-200 bg-rose-50 text-rose-900"
                }`}
              >
                {documentFeedback.message}
              </div>
            )}

            <form
              onSubmit={(event) => {
                void handleIssueDeclaration(event);
              }}
              className="mt-4 space-y-3"
            >
              <div>
                <label
                  htmlFor="declarationTitle"
                  className="block text-xs font-semibold text-[#263547]"
                >
                  Título do Documento
                </label>
                <input
                  id="declarationTitle"
                  type="text"
                  value={declarationTitle}
                  onChange={(e) => setDeclarationTitle(e.target.value)}
                  className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]/60"
                />
              </div>

              <div>
                <label
                  htmlFor="declarationBody"
                  className="block text-xs font-semibold text-[#263547]"
                >
                  Conteúdo da Declaração <span className="text-rose-600">*</span>
                </label>
                <textarea
                  id="declarationBody"
                  rows={4}
                  required
                  value={declarationBody}
                  onChange={(e) => setDeclarationBody(e.target.value)}
                  placeholder="Redija a declaração psicológica conforme Resolução CFP nº 06/2019..."
                  className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]/60"
                />
              </div>

              <div>
                <label
                  htmlFor="declarationObservations"
                  className="block text-xs font-semibold text-[#263547]"
                >
                  Observações (opcional)
                </label>
                <input
                  id="declarationObservations"
                  type="text"
                  value={declarationObservations}
                  onChange={(e) => setDeclarationObservations(e.target.value)}
                  placeholder="Ex.: Sem registro de diagnóstico ou CID"
                  className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]/60"
                />
              </div>

              <button
                type="submit"
                disabled={isIssuingDocument}
                className="inline-flex min-h-10 w-full items-center justify-center rounded-lg bg-[#263547] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#1B2735] disabled:opacity-60"
              >
                {isIssuingDocument ? "Emitindo PDF..." : "Emitir Declaração Psicológica"}
              </button>
            </form>

            {/* Issued Documents List */}
            {documents.length > 0 && (
              <div className="mt-5 border-t border-slate-100 pt-4">
                <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">
                  Declarações Emitidas neste Atendimento
                </h3>
                <ul className="mt-2.5 space-y-2.5">
                  {documents.map((doc) => (
                    <li
                      key={doc.id}
                      className="flex items-center justify-between gap-2 rounded-xl border border-[var(--brand-aqua-border)] bg-[#F4FAFB] p-3"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-xs font-semibold text-[#263547]">
                          {doc.payload.title ?? "Declaração Psicológica"}
                        </p>
                        <p className="mt-0.5 font-mono text-[11px] text-[#1E7A84]">
                          {doc.verificationCode}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          {formatDateTimeBahia(doc.issuedAt)}
                        </p>
                      </div>
                      <a
                        href={`/api/v1/documents/${doc.id}/pdf`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex shrink-0 items-center rounded-lg bg-[#1E7A84] px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#176169]"
                      >
                        Abrir PDF
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>

          {/* Previous Sessions List (Decrypted for owning CRP psychologist only) */}
          <section className="rounded-2xl border border-[var(--brand-aqua-border)] bg-white p-5 shadow-xs">
            <h2 className="text-base font-bold text-[#263547]">
              Sessões Anteriores ({previousRecords.length})
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Histórico sigiloso descriptografado exclusivamente para o seu CRP.
            </p>

            {isLoadingData ? (
              <div className="mt-4 space-y-2.5">
                <div className="h-14 animate-pulse rounded-xl bg-slate-100" />
                <div className="h-14 animate-pulse rounded-xl bg-slate-100" />
              </div>
            ) : previousRecords.length === 0 ? (
              <div className="mt-4 rounded-xl border border-dashed border-slate-200 bg-slate-50 p-4 text-center text-xs text-slate-500">
                Nenhuma sessão psicológica anterior registrada para este paciente.
              </div>
            ) : (
              <ul className="mt-4 space-y-3">
                {previousRecords.map((rec) => {
                  const isExpanded = expandedHistoryId === rec.id;
                  return (
                    <li
                      key={rec.id}
                      className="rounded-xl border border-slate-200 bg-[#F4FAFB]/70 transition-colors"
                    >
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedHistoryId((prev) => (prev === rec.id ? null : rec.id))
                        }
                        className="flex w-full items-center justify-between gap-2 px-3.5 py-3 text-left"
                      >
                        <div>
                          <p className="text-xs font-bold text-[#263547]">
                            {rec.sessionNumber !== null
                              ? `Sessão nº ${rec.sessionNumber}`
                              : "Sessão Psicológica"}
                          </p>
                          <p className="mt-0.5 text-[11px] text-slate-500">
                            {formatDateTimeBahia(rec.signedAt ?? rec.createdAt)}
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                              rec.status === "SIGNED"
                                ? "bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200"
                                : "bg-amber-50 text-amber-800 ring-1 ring-amber-200"
                            }`}
                          >
                            {rec.status === "SIGNED" ? "Assinado" : "Rascunho"}
                          </span>
                          <span className="text-xs font-semibold text-[#1E7A84]">
                            {isExpanded ? "Ocultar" : "Ler"}
                          </span>
                        </div>
                      </button>

                      {isExpanded && (
                        <div className="space-y-2.5 border-t border-slate-200 bg-white px-3.5 py-3 text-xs text-[#263547]">
                          <div>
                            <p className="font-semibold text-[#1E7A84]">Demanda / Queixa</p>
                            <p className="mt-0.5 whitespace-pre-wrap">
                              {rec.content.demandOrComplaint}
                            </p>
                          </div>
                          <div>
                            <p className="font-semibold text-[#1E7A84]">Evolução</p>
                            <p className="mt-0.5 whitespace-pre-wrap">
                              {rec.content.sessionEvolution}
                            </p>
                          </div>
                          {rec.content.therapeuticPlan !== undefined &&
                            rec.content.therapeuticPlan !== null && (
                              <div>
                                <p className="font-semibold text-[#1E7A84]">Plano Terapêutico</p>
                                <p className="mt-0.5 whitespace-pre-wrap">
                                  {rec.content.therapeuticPlan}
                                </p>
                              </div>
                            )}
                          {rec.content.interventions !== undefined &&
                            rec.content.interventions !== null && (
                              <div>
                                <p className="font-semibold text-[#1E7A84]">Intervenções</p>
                                <p className="mt-0.5 whitespace-pre-wrap">
                                  {rec.content.interventions}
                                </p>
                              </div>
                            )}
                          {rec.content.riskAssessment !== undefined &&
                            rec.content.riskAssessment !== null && (
                              <div>
                                <p className="font-semibold text-[#1E7A84]">Avaliação de Risco</p>
                                <p className="mt-0.5 whitespace-pre-wrap">
                                  {rec.content.riskAssessment}
                                </p>
                              </div>
                            )}
                          {rec.content.nextSessionFocus !== undefined &&
                            rec.content.nextSessionFocus !== null && (
                              <div>
                                <p className="font-semibold text-[#1E7A84]">
                                  Foco da Próxima Sessão
                                </p>
                                <p className="mt-0.5 whitespace-pre-wrap">
                                  {rec.content.nextSessionFocus}
                                </p>
                              </div>
                            )}
                          {rec.addendums.length > 0 && (
                            <div className="border-t border-slate-100 pt-2">
                              <p className="font-semibold text-[#263547]">
                                Adendos ({rec.addendums.length})
                              </p>
                              <ul className="mt-1 space-y-1.5">
                                {rec.addendums.map((add) => (
                                  <li
                                    key={add.id}
                                    className="rounded-lg bg-slate-50 p-2 text-[11px]"
                                  >
                                    <span className="font-semibold text-[#1E7A84]">
                                      {formatDateTimeBahia(add.createdAt)}
                                    </span>
                                    <p className="mt-0.5 whitespace-pre-wrap">{add.content}</p>
                                  </li>
                                ))}
                              </ul>
                            </div>
                          )}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
