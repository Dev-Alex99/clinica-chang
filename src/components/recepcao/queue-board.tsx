"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { z } from "zod";
import {
  ENCOUNTER_PRIORITIES,
  INTERNAL_REFERRAL_KINDS,
  INTERNAL_REFERRAL_STATUSES,
  INTERNAL_REFERRAL_URGENCIES,
} from "@/db/schema/enums";
import type { EncounterPriority, EncounterStatus } from "@/db/schema/enums";
import { calculateAgeYears } from "@/lib/patients/patient-schemas";
import { stripNonDigits } from "@/lib/validators/br";
import {
  addDaysToIsoDate,
  formatShortDatePtBr,
  getTodayBahiaDateString,
  QuickScheduleModal,
} from "@/components/shared/quick-schedule-modal";
import {
  calculateElapsedMinutes,
  CLINICAL_DOCUMENT_TYPE_LABELS,
  ENCOUNTER_STATUS_LABELS,
  encountersListResponseSchema,
  formatElapsedMinutesPtBr,
  formatTimeBahia,
  getPatientDisplayName,
  getReleasedDocumentTitle,
  parseApiError,
  patientDetailResponseSchema,
  patientsListResponseSchema,
  PRIORITY_BADGE_STYLES,
  PRIORITY_LABELS,
  releasedDocumentsResponseSchema,
} from "./types";
import type {
  ClinicCatalogDto,
  EncounterQueueItemDto,
  PatientListItemDto,
  ReleasedDocumentItemDto,
} from "./types";

export interface QueueBoardProps {
  readonly catalog: ClinicCatalogDto;
  readonly refreshSignal?: number;
}

interface ReassignDraft {
  readonly encounterId: string;
  readonly version: number;
  readonly professionalId: string;
  readonly roomId: string;
  readonly priorityLevel: EncounterPriority;
}

interface WalkInFormState {
  patientId: string;
  professionalId: string;
  specialtyId: string;
  roomId: string;
  priorityLevel: EncounterPriority;
}

interface EncounterDocsState {
  readonly isLoading: boolean;
  readonly error: string | null;
  readonly items: readonly ReleasedDocumentItemDto[];
}

const internalReferralItemSchema = z.object({
  id: z.string(),
  patientId: z.string(),
  patientDisplayName: z.string(),
  sourceEncounterId: z.string().nullable(),
  fromProfessionalId: z.string(),
  fromProfessionalName: z.string(),
  targetSpecialtyId: z.string().nullable(),
  targetSpecialtyName: z.string().nullable(),
  targetProfessionalId: z.string().nullable(),
  targetProfessionalName: z.string().nullable(),
  kind: z.enum(INTERNAL_REFERRAL_KINDS),
  urgency: z.enum(INTERNAL_REFERRAL_URGENCIES),
  suggestedDays: z.number().nullable(),
  notes: z.string().nullable(),
  status: z.enum(INTERNAL_REFERRAL_STATUSES),
  createdAt: z.string(),
});

type InternalReferralItemDto = z.infer<typeof internalReferralItemSchema>;

const internalReferralsResponseSchema = z.object({
  data: z.array(internalReferralItemSchema),
});

const documentShareResponseSchema = z.object({
  data: z.object({
    id: z.string(),
    token: z.string(),
    path: z.string(),
    expiresAt: z.string(),
  }),
});

function buildWhatsAppBrazilDigits(rawPhone: string): string {
  const digits = stripNonDigits(rawPhone);
  if (digits.length === 10 || digits.length === 11) {
    return `55${digits}`;
  }
  return digits;
}

function WhatsAppIcon() {
  return (
    <svg
      aria-hidden="true"
      className="h-3.5 w-3.5"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />
    </svg>
  );
}

function getWaitTimeBadgeClasses(minutes: number): string {
  if (minutes >= 30) {
    return "bg-red-50 text-red-800 border-red-200";
  }
  if (minutes >= 15) {
    return "bg-amber-50 text-amber-900 border-amber-200";
  }
  return "bg-emerald-50 text-emerald-800 border-emerald-200";
}

function CloseIcon() {
  return (
    <svg
      aria-hidden="true"
      className="h-4 w-4"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </svg>
  );
}

function DocumentIcon() {
  return (
    <svg
      aria-hidden="true"
      className="h-3.5 w-3.5"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <polyline points="14 2 14 8 20 8" />
      <line x1="16" y1="13" x2="8" y2="13" />
      <line x1="16" y1="17" x2="8" y2="17" />
    </svg>
  );
}

function PrinterIcon() {
  return (
    <svg
      aria-hidden="true"
      className="h-3.5 w-3.5"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <polyline points="6 9 6 2 18 2 18 9" />
      <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
      <rect x="6" y="14" width="12" height="8" />
    </svg>
  );
}

function ChevronIcon({ expanded }: { readonly expanded: boolean }) {
  return (
    <svg
      aria-hidden="true"
      className={`h-4 w-4 transition-transform ${expanded ? "rotate-180" : ""}`}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <polyline points="6 9 12 15 18 9" />
    </svg>
  );
}

export function QueueBoard({ catalog, refreshSignal = 0 }: QueueBoardProps) {
  const [encounters, setEncounters] = useState<EncounterQueueItemDto[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [professionalFilter, setProfessionalFilter] = useState<string>("");
  const [showFinished, setShowFinished] = useState(false);

  const [banner, setBanner] = useState<{
    readonly tone: "success" | "warning" | "error";
    readonly text: string;
  } | null>(null);

  const [busyEncounterId, setBusyEncounterId] = useState<string | null>(null);
  const [reassignDraft, setReassignDraft] = useState<ReassignDraft | null>(null);

  // Released documents popover state per encounter
  const [openDocsEncounterId, setOpenDocsEncounterId] = useState<string | null>(null);
  const [docsByEncounter, setDocsByEncounter] = useState<
    Record<string, EncounterDocsState>
  >({});
  const [sharingDocId, setSharingDocId] = useState<string | null>(null);
  const patientPhoneCacheRef = useRef<Record<string, string>>({});

  // Pending clinic referrals strip state
  const [pendingReferrals, setPendingReferrals] = useState<InternalReferralItemDto[]>([]);
  const [busyReferralId, setBusyReferralId] = useState<string | null>(null);
  const [resolvingReferralId, setResolvingReferralId] = useState<string | null>(null);
  const [schedulingReferral, setSchedulingReferral] =
    useState<InternalReferralItemDto | null>(null);

  // Quick Walk-in Check-in Modal
  const [isWalkInModalOpen, setIsWalkInModalOpen] = useState(false);
  const [patientSearchTerm, setPatientSearchTerm] = useState("");
  const [patientResults, setPatientResults] = useState<PatientListItemDto[]>([]);
  const [isSearchingPatients, setIsSearchingPatients] = useState(false);
  const [selectedPatientLabel, setSelectedPatientLabel] = useState("");
  const [autoSuggestedPriority60Plus, setAutoSuggestedPriority60Plus] = useState(false);
  const [walkInError, setWalkInError] = useState<string | null>(null);
  const [isSubmittingWalkIn, setIsSubmittingWalkIn] = useState(false);
  const [walkInForm, setWalkInForm] = useState<WalkInFormState>(() => {
    const firstProf = catalog.professionals[0];
    return {
      patientId: "",
      professionalId: firstProf?.id ?? "",
      specialtyId: firstProf?.specialtyIds[0] ?? catalog.specialties[0]?.id ?? "",
      roomId: firstProf?.defaultRoomId ?? catalog.rooms[0]?.id ?? "",
      priorityLevel: "NORMAL",
    };
  });

  const fetchEncounters = useCallback(async (silent = false) => {
    if (!silent) {
      setIsLoading(true);
    }
    setLoadError(null);
    try {
      const response = await fetch("/api/v1/encounters", {
        credentials: "same-origin",
        cache: "no-store",
      });

      let rawBody: unknown = null;
      try {
        rawBody = await response.json();
      } catch {
        rawBody = null;
      }

      if (!response.ok) {
        const parsedErr = parseApiError(
          rawBody,
          "Não foi possível carregar a sala de espera.",
        );
        setLoadError(parsedErr.message);
        return;
      }

      const parsed = encountersListResponseSchema.safeParse(rawBody);
      if (!parsed.success) {
        setLoadError("Formato inesperado ao carregar a fila.");
        return;
      }

      setEncounters(parsed.data.data);
    } catch {
      setLoadError("Erro de conexão ao atualizar a sala de espera.");
    } finally {
      if (!silent) {
        setIsLoading(false);
      }
    }
  }, []);

  const fetchPendingReferrals = useCallback(async () => {
    try {
      const response = await fetch("/api/v1/referrals?status=PENDING", {
        credentials: "same-origin",
        cache: "no-store",
      });
      if (!response.ok) {
        return;
      }
      let rawBody: unknown = null;
      try {
        rawBody = await response.json();
      } catch {
        rawBody = null;
      }
      const parsed = internalReferralsResponseSchema.safeParse(rawBody);
      if (parsed.success) {
        setPendingReferrals(parsed.data.data);
      }
    } catch {
      // Keep current referrals on transient network error
    }
  }, []);

  useEffect(() => {
    void fetchEncounters(false);
    void fetchPendingReferrals();
  }, [fetchEncounters, fetchPendingReferrals, refreshSignal]);

  // Live wait-time clock (updates every 30s)
  useEffect(() => {
    const interval = setInterval(() => {
      setNowMs(Date.now());
    }, 30_000);
    return () => clearInterval(interval);
  }, []);

  // Real-time SSE subscription
  useEffect(() => {
    if (typeof EventSource === "undefined") {
      return;
    }

    const eventSource = new EventSource("/api/v1/encounters/stream");

    const handleQueueChange = (): void => {
      void fetchEncounters(true);
      void fetchPendingReferrals();
    };

    eventSource.onmessage = handleQueueChange;
    eventSource.addEventListener("ENCOUNTER_CREATED", handleQueueChange);
    eventSource.addEventListener("ENCOUNTER_UPDATED", handleQueueChange);
    eventSource.addEventListener("ENCOUNTER_REASSIGNED", handleQueueChange);

    return () => {
      eventSource.removeEventListener("ENCOUNTER_CREATED", handleQueueChange);
      eventSource.removeEventListener("ENCOUNTER_UPDATED", handleQueueChange);
      eventSource.removeEventListener("ENCOUNTER_REASSIGNED", handleQueueChange);
      eventSource.close();
    };
  }, [fetchEncounters, fetchPendingReferrals]);

  // Patient search inside Walk-in modal
  useEffect(() => {
    if (!isWalkInModalOpen) {
      return;
    }

    const timer = setTimeout(() => {
      void (async () => {
        setIsSearchingPatients(true);
        try {
          const params = new URLSearchParams({ limit: "10" });
          if (patientSearchTerm.trim().length > 0) {
            params.set("q", patientSearchTerm.trim());
          }
          const response = await fetch(`/api/v1/patients?${params.toString()}`, {
            credentials: "same-origin",
            cache: "no-store",
          });
          if (!response.ok) {
            return;
          }
          const rawBody: unknown = await response.json();
          const parsed = patientsListResponseSchema.safeParse(rawBody);
          if (parsed.success) {
            setPatientResults(parsed.data.data);
          }
        } catch {
          // Keep current results
        } finally {
          setIsSearchingPatients(false);
        }
      })();
    }, 220);

    return () => clearTimeout(timer);
  }, [isWalkInModalOpen, patientSearchTerm]);

  async function toggleEncounterDocuments(encounterId: string): Promise<void> {
    if (openDocsEncounterId === encounterId) {
      setOpenDocsEncounterId(null);
      return;
    }

    setOpenDocsEncounterId(encounterId);
    setDocsByEncounter((prev) => ({
      ...prev,
      [encounterId]: {
        isLoading: true,
        error: null,
        items: prev[encounterId]?.items ?? [],
      },
    }));

    try {
      const params = new URLSearchParams({ encounterId });
      const response = await fetch(`/api/v1/documents?${params.toString()}`, {
        credentials: "same-origin",
        cache: "no-store",
      });

      let rawBody: unknown = null;
      try {
        rawBody = await response.json();
      } catch {
        rawBody = null;
      }

      if (!response.ok) {
        const parsedErr = parseApiError(
          rawBody,
          "Não foi possível consultar os documentos liberados.",
        );
        setDocsByEncounter((prev) => ({
          ...prev,
          [encounterId]: {
            isLoading: false,
            error: parsedErr.message,
            items: [],
          },
        }));
        return;
      }

      const parsed = releasedDocumentsResponseSchema.safeParse(rawBody);
      if (!parsed.success) {
        setDocsByEncounter((prev) => ({
          ...prev,
          [encounterId]: {
            isLoading: false,
            error: "Formato inesperado ao carregar os documentos.",
            items: [],
          },
        }));
        return;
      }

      const releasedItems = parsed.data.data.filter(
        (doc) =>
          doc.releasedForReception &&
          (doc.revokedAt === undefined || doc.revokedAt === null),
      );

      setDocsByEncounter((prev) => ({
        ...prev,
        [encounterId]: {
          isLoading: false,
          error: null,
          items: releasedItems,
        },
      }));
    } catch {
      setDocsByEncounter((prev) => ({
        ...prev,
        [encounterId]: {
          isLoading: false,
          error: "Erro de conexão ao consultar documentos liberados.",
          items: [],
        },
      }));
    }
  }

  async function handleResolveReferral(
    referral: InternalReferralItemDto,
    status: "ENQUEUED" | "SCHEDULED" | "DISMISSED",
  ): Promise<void> {
    if (busyReferralId !== null) {
      return;
    }
    setBanner(null);
    setBusyReferralId(referral.id);

    try {
      const response = await fetch(`/api/v1/referrals/${referral.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ status }),
      });

      let rawBody: unknown = null;
      try {
        rawBody = await response.json();
      } catch {
        rawBody = null;
      }

      if (!response.ok) {
        const parsedErr = parseApiError(
          rawBody,
          "Não foi possível atualizar a solicitação do consultório.",
        );
        setBanner({ tone: "error", text: parsedErr.message });
        if (response.status === 409) {
          await fetchPendingReferrals();
        }
        return;
      }

      const actionLabel =
        status === "SCHEDULED"
          ? "marcada como agendada"
          : status === "ENQUEUED"
            ? "encaminhada para a fila"
            : "dispensada";

      setBanner({
        tone: "success",
        text: `Solicitação de ${referral.patientDisplayName} ${actionLabel}.`,
      });
      await fetchPendingReferrals();
    } catch {
      setBanner({
        tone: "error",
        text: "Erro de conexão ao atualizar a solicitação do consultório.",
      });
    } finally {
      setBusyReferralId(null);
    }
  }

  function openWalkInFromReferral(referral: InternalReferralItemDto): void {
    const matchedProf =
      (referral.targetProfessionalId !== null
        ? catalog.professionals.find((p) => p.id === referral.targetProfessionalId)
        : undefined) ??
      (referral.targetSpecialtyId !== null
        ? catalog.professionals.find((p) =>
            p.specialtyIds.includes(referral.targetSpecialtyId ?? ""),
          )
        : undefined) ??
      catalog.professionals[0];

    const matchedSpecId =
      referral.targetSpecialtyId ??
      matchedProf?.specialtyIds[0] ??
      catalog.specialties[0]?.id ??
      "";
    const matchedRoomId =
      matchedProf?.defaultRoomId ?? catalog.rooms[0]?.id ?? "";

    setPatientSearchTerm(referral.patientDisplayName);
    setSelectedPatientLabel(referral.patientDisplayName);
    setAutoSuggestedPriority60Plus(false);
    setWalkInError(null);
    setResolvingReferralId(referral.id);
    setWalkInForm({
      patientId: referral.patientId,
      professionalId: matchedProf?.id ?? "",
      specialtyId: matchedSpecId,
      roomId: matchedRoomId,
      priorityLevel: "NORMAL",
    });
    setIsWalkInModalOpen(true);
  }

  async function handleShareDocumentWhatsApp(
    doc: ReleasedDocumentItemDto,
    patientDisplayName: string,
  ): Promise<void> {
    if (sharingDocId !== null) {
      return;
    }
    setBanner(null);
    setSharingDocId(doc.id);

    try {
      const shareResponse = await fetch(`/api/v1/documents/${doc.id}/share`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({}),
      });

      let shareRawBody: unknown = null;
      try {
        shareRawBody = await shareResponse.json();
      } catch {
        shareRawBody = null;
      }

      if (!shareResponse.ok) {
        const parsedErr = parseApiError(
          shareRawBody,
          "Não foi possível gerar o link seguro do documento.",
        );
        setBanner({ tone: "error", text: parsedErr.message });
        return;
      }

      const parsedShare = documentShareResponseSchema.safeParse(shareRawBody);
      if (!parsedShare.success) {
        setBanner({
          tone: "error",
          text: "Resposta inesperada ao gerar o link de compartilhamento.",
        });
        return;
      }

      const shareUrl = `${window.location.origin}${parsedShare.data.data.path}`;
      const title = getReleasedDocumentTitle(doc);
      const message = `Olá, ${patientDisplayName}! Seu documento (${title}) da Clínica Chang está disponível no link seguro abaixo:\n${shareUrl}\n\nPara abrir o PDF, informe os 4 últimos dígitos do seu CPF.`;

      let phone = patientPhoneCacheRef.current[doc.patientId] ?? "";
      if (phone.length === 0) {
        try {
          const patientResponse = await fetch(`/api/v1/patients/${doc.patientId}`, {
            credentials: "same-origin",
            cache: "no-store",
          });
          if (patientResponse.ok) {
            const patientRaw: unknown = await patientResponse.json();
            const parsedPatient = patientDetailResponseSchema.safeParse(patientRaw);
            if (parsedPatient.success) {
              phone = parsedPatient.data.data.phone;
              patientPhoneCacheRef.current[doc.patientId] = phone;
            }
          }
        } catch {
          // Fall back to copying link if patient phone cannot be loaded
        }
      }

      const waDigits = buildWhatsAppBrazilDigits(phone);
      if (waDigits.length >= 10) {
        const waUrl = `https://wa.me/${waDigits}?text=${encodeURIComponent(message)}`;
        window.open(waUrl, "_blank", "noopener,noreferrer");
        setBanner({
          tone: "success",
          text: `Link protegido por CPF gerado para "${title}" e aberto no WhatsApp.`,
        });
      } else {
        try {
          await navigator.clipboard.writeText(shareUrl);
          setBanner({
            tone: "success",
            text: `Link protegido por CPF copiado! Envie ao paciente e oriente a desbloquear com os 4 últimos dígitos do CPF.`,
          });
        } catch {
          setBanner({
            tone: "warning",
            text: `Link gerado (protegido pelos 4 últimos dígitos do CPF): ${shareUrl}`,
          });
        }
      }
    } catch {
      setBanner({
        tone: "error",
        text: "Erro de conexão ao compartilhar documento.",
      });
    } finally {
      setSharingDocId(null);
    }
  }

  function openWalkInModal(): void {
    const defaultProf =
      catalog.professionals.find((prof) => prof.id === professionalFilter) ??
      catalog.professionals[0];
    setPatientSearchTerm("");
    setSelectedPatientLabel("");
    setAutoSuggestedPriority60Plus(false);
    setWalkInError(null);
    setResolvingReferralId(null);
    setWalkInForm({
      patientId: "",
      professionalId: defaultProf?.id ?? "",
      specialtyId: defaultProf?.specialtyIds[0] ?? catalog.specialties[0]?.id ?? "",
      roomId: defaultProf?.defaultRoomId ?? catalog.rooms[0]?.id ?? "",
      priorityLevel: "NORMAL",
    });
    setIsWalkInModalOpen(true);
  }

  function handleSelectWalkInPatient(patient: PatientListItemDto): void {
    const label = getPatientDisplayName(patient);
    const age = calculateAgeYears(patient.birthDate);
    const isSenior60Plus = age >= 60;

    setSelectedPatientLabel(label);
    setAutoSuggestedPriority60Plus(isSenior60Plus);
    setWalkInForm((prev) => ({
      ...prev,
      patientId: patient.id,
      priorityLevel: isSenior60Plus
        ? "PRIORITY_LEGAL"
        : autoSuggestedPriority60Plus
          ? "NORMAL"
          : prev.priorityLevel,
    }));
  }

  function handleWalkInProfessionalChange(nextProfId: string): void {
    const prof = catalog.professionals.find((item) => item.id === nextProfId);
    setWalkInForm((prev) => ({
      ...prev,
      professionalId: nextProfId,
      specialtyId: prof?.specialtyIds[0] ?? prev.specialtyId,
      roomId: prof?.defaultRoomId ?? prev.roomId,
    }));
  }

  async function handleCreateWalkIn(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setWalkInError(null);

    if (walkInForm.patientId.length === 0) {
      setWalkInError("Selecione um paciente para realizar o check-in.");
      return;
    }
    if (
      walkInForm.professionalId.length === 0 ||
      walkInForm.specialtyId.length === 0 ||
      walkInForm.roomId.length === 0
    ) {
      setWalkInError("Selecione profissional, especialidade e consultório.");
      return;
    }

    setIsSubmittingWalkIn(true);
    try {
      const response = await fetch("/api/v1/encounters", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          patientId: walkInForm.patientId,
          professionalId: walkInForm.professionalId,
          specialtyId: walkInForm.specialtyId,
          roomId: walkInForm.roomId,
          priorityLevel: walkInForm.priorityLevel,
        }),
      });

      let rawBody: unknown = null;
      try {
        rawBody = await response.json();
      } catch {
        rawBody = null;
      }

      if (!response.ok) {
        const parsedErr = parseApiError(
          rawBody,
          "Não foi possível realizar o check-in avulso.",
        );
        setWalkInError(parsedErr.message);
        return;
      }

      const linkedReferralId = resolvingReferralId;
      if (linkedReferralId !== null) {
        try {
          await fetch(`/api/v1/referrals/${linkedReferralId}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            credentials: "same-origin",
            body: JSON.stringify({ status: "ENQUEUED" }),
          });
        } catch {
          // Encounter was created; reception can retry referral resolution if needed.
        }
      }

      setIsWalkInModalOpen(false);
      setResolvingReferralId(null);
      setBanner({
        tone: "success",
        text:
          linkedReferralId !== null
            ? `${selectedPatientLabel || "Paciente"} encaminhado(a) para a fila (${PRIORITY_LABELS[walkInForm.priorityLevel]}).`
            : `Check-in avulso realizado para ${selectedPatientLabel || "o paciente"} (${PRIORITY_LABELS[walkInForm.priorityLevel]}).`,
      });
      await Promise.all([fetchEncounters(true), fetchPendingReferrals()]);
    } catch {
      setWalkInError("Erro de conexão ao registrar check-in avulso.");
    } finally {
      setIsSubmittingWalkIn(false);
    }
  }

  async function handleTransition(
    encounter: EncounterQueueItemDto,
    targetStatus: Extract<EncounterStatus, "CANCELLED" | "NO_SHOW">,
  ): Promise<void> {
    if (busyEncounterId !== null) {
      return;
    }
    setBanner(null);
    setBusyEncounterId(encounter.id);

    try {
      const response = await fetch(`/api/v1/encounters/${encounter.id}/transition`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          targetStatus,
          version: encounter.version,
        }),
      });

      let rawBody: unknown = null;
      try {
        rawBody = await response.json();
      } catch {
        rawBody = null;
      }

      if (response.status === 409) {
        setBanner({
          tone: "warning",
          text: "Este atendimento foi atualizado por outro usuário. A fila foi recarregada automaticamente.",
        });
        setReassignDraft(null);
        await fetchEncounters(true);
        return;
      }

      if (!response.ok) {
        const parsedErr = parseApiError(
          rawBody,
          "Não foi possível atualizar o status do atendimento.",
        );
        setBanner({ tone: "error", text: parsedErr.message });
        return;
      }

      setBanner({
        tone: "success",
        text: `${encounter.patientDisplayName} marcado(a) como "${ENCOUNTER_STATUS_LABELS[targetStatus]}".`,
      });
      await fetchEncounters(true);
    } catch {
      setBanner({
        tone: "error",
        text: "Erro de conexão ao atualizar o atendimento.",
      });
    } finally {
      setBusyEncounterId(null);
    }
  }

  async function handleReassignSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (reassignDraft === null || busyEncounterId !== null) {
      return;
    }

    setBanner(null);
    setBusyEncounterId(reassignDraft.encounterId);

    try {
      const response = await fetch(
        `/api/v1/encounters/${reassignDraft.encounterId}/reassign`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({
            version: reassignDraft.version,
            professionalId: reassignDraft.professionalId,
            roomId: reassignDraft.roomId,
            priorityLevel: reassignDraft.priorityLevel,
          }),
        },
      );

      let rawBody: unknown = null;
      try {
        rawBody = await response.json();
      } catch {
        rawBody = null;
      }

      if (response.status === 409) {
        setBanner({
          tone: "warning",
          text: "Este atendimento foi atualizado por outro usuário enquanto você editava. A fila foi recarregada automaticamente.",
        });
        setReassignDraft(null);
        await fetchEncounters(true);
        return;
      }

      if (!response.ok) {
        const parsedErr = parseApiError(
          rawBody,
          "Não foi possível reencaminhar o paciente.",
        );
        setBanner({ tone: "error", text: parsedErr.message });
        return;
      }

      setReassignDraft(null);
      setBanner({
        tone: "success",
        text: "Encaminhamento atualizado com sucesso.",
      });
      await fetchEncounters(true);
    } catch {
      setBanner({
        tone: "error",
        text: "Erro de conexão ao reencaminhar atendimento.",
      });
    } finally {
      setBusyEncounterId(null);
    }
  }

  const filteredEncounters =
    professionalFilter.length > 0
      ? encounters.filter((item) => item.professionalId === professionalFilter)
      : encounters;

  const waitingItems = filteredEncounters.filter((item) => item.status === "WAITING");
  const calledItems = filteredEncounters.filter((item) => item.status === "CALLED");
  const inProgressItems = filteredEncounters.filter(
    (item) => item.status === "IN_PROGRESS",
  );
  const finishedItems = filteredEncounters.filter(
    (item) =>
      item.status === "FINISHED" ||
      item.status === "CANCELLED" ||
      item.status === "NO_SHOW",
  );

  const walkInProf = catalog.professionals.find(
    (prof) => prof.id === walkInForm.professionalId,
  );
  const walkInSpecialties =
    walkInProf !== undefined && walkInProf.specialtyIds.length > 0
      ? catalog.specialties.filter((spec) => walkInProf.specialtyIds.includes(spec.id))
      : catalog.specialties;

  function renderDocumentsPopover(encounterId: string, patientDisplayName: string) {
    if (openDocsEncounterId !== encounterId) {
      return null;
    }

    const state = docsByEncounter[encounterId];

    return (
      <div className="mt-2.5 rounded-lg border border-[#C3E7EC] bg-[#E6F6F8]/55 p-2.5 text-xs">
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <span className="font-semibold text-[#263547]">Documentos Liberados</span>
          <button
            type="button"
            onClick={() => setOpenDocsEncounterId(null)}
            className="text-[11px] font-semibold text-[#1E7A84] hover:text-[#263547]"
          >
            Fechar
          </button>
        </div>

        {state === undefined || state.isLoading ? (
          <p className="py-1.5 text-slate-600">Consultando documentos...</p>
        ) : state.error !== null ? (
          <p className="py-1 text-red-700">{state.error}</p>
        ) : state.items.length === 0 ? (
          <p className="py-1 text-slate-600">Nenhum documento liberado</p>
        ) : (
          <ul className="space-y-1.5">
            {state.items.map((doc) => {
              const title = getReleasedDocumentTitle(doc);
              const typeLabel = CLINICAL_DOCUMENT_TYPE_LABELS[doc.documentType];
              const isSharingThis = sharingDocId === doc.id;
              return (
                <li
                  key={doc.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#C3E7EC]/80 bg-white px-2.5 py-1.5"
                >
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-[#263547]">{title}</p>
                    <p className="tabular-nums text-[11px] text-slate-500">
                      {typeLabel !== title ? `${typeLabel} • ` : ""}
                      Emitido às {formatTimeBahia(doc.issuedAt)}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      disabled={sharingDocId !== null}
                      onClick={() => {
                        void handleShareDocumentWhatsApp(doc, patientDisplayName);
                      }}
                      title="Gerar link protegido por CPF e enviar por WhatsApp"
                      className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 text-[11px] font-semibold text-emerald-800 transition-colors hover:bg-emerald-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 disabled:opacity-60"
                    >
                      <WhatsAppIcon />
                      <span>{isSharingThis ? "Gerando..." : "WhatsApp"}</span>
                    </button>
                    <a
                      href={`/api/v1/documents/${doc.id}/pdf`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md bg-[#263547] px-2.5 text-[11px] font-semibold text-white transition-colors hover:bg-[#1B2735] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84]"
                    >
                      <PrinterIcon />
                      <span>Imprimir PDF</span>
                    </a>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    );
  }

  function renderEncounterCard(encounter: EncounterQueueItemDto) {
    const elapsedMinutes = calculateElapsedMinutes(encounter.checkedInAt, nowMs);
    const canModify =
      encounter.status === "WAITING" || encounter.status === "CALLED";
    const canViewDocs = encounter.status === "IN_PROGRESS";
    const isReassigningThis = reassignDraft?.encounterId === encounter.id;
    const isBusy = busyEncounterId === encounter.id;
    const isDocsOpen = openDocsEncounterId === encounter.id;

    return (
      <article
        key={encounter.id}
        className="rounded-xl border border-[#C3E7EC]/80 bg-white p-3 shadow-xs transition-shadow hover:shadow-sm"
      >
        {/* Line 1: Queue # + Patient Name + Wait Badge */}
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span className="inline-flex shrink-0 items-center rounded-md bg-[#263547] px-1.5 py-0.5 font-mono text-[11px] font-bold tabular-nums text-white">
              {encounter.queueNumber}
            </span>
            <h3 className="truncate text-sm font-bold text-[#263547]">
              {encounter.patientDisplayName}
            </h3>
          </div>

          <span
            className={`inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold tabular-nums ${getWaitTimeBadgeClasses(elapsedMinutes)}`}
          >
            {formatElapsedMinutesPtBr(elapsedMinutes)}
          </span>
        </div>

        {/* Line 2: Priority + Professional/Room + Check-in time */}
        <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600">
          <span
            className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold ${PRIORITY_BADGE_STYLES[encounter.priorityLevel]}`}
          >
            {PRIORITY_LABELS[encounter.priorityLevel]}
          </span>
          <span className="truncate font-medium text-slate-800">
            {encounter.professionalName}
          </span>
          <span className="text-slate-300" aria-hidden="true">
            /
          </span>
          <span className="font-semibold text-[#1E7A84]">{encounter.roomName}</span>
          <span className="tabular-nums text-[11px] text-slate-500">
            • {formatTimeBahia(encounter.checkedInAt)}
            {encounter.startedAt !== null
              ? ` (início ${formatTimeBahia(encounter.startedAt)})`
              : encounter.calledAt !== null
                ? ` (chamado ${formatTimeBahia(encounter.calledAt)})`
                : ""}
          </span>
        </div>

        {/* Line 3: Compact inline action strip */}
        {canModify && !isReassigningThis && (
          <div className="mt-2.5 flex items-center gap-1.5 border-t border-slate-100 pt-2">
            <button
              type="button"
              disabled={isBusy}
              onClick={() =>
                setReassignDraft({
                  encounterId: encounter.id,
                  version: encounter.version,
                  professionalId: encounter.professionalId,
                  roomId: encounter.roomId,
                  priorityLevel: encounter.priorityLevel,
                })
              }
              className="inline-flex h-8 flex-1 items-center justify-center rounded-lg border border-[#C3E7EC] bg-[#E6F6F8] px-2.5 text-xs font-semibold text-[#263547] transition-colors hover:bg-[#D5EFF3] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84] disabled:opacity-60"
            >
              Encaminhar
            </button>
            <button
              type="button"
              disabled={isBusy}
              onClick={() => {
                void handleTransition(encounter, "NO_SHOW");
              }}
              className="inline-flex h-8 items-center justify-center rounded-lg border border-amber-300 bg-white px-2.5 text-xs font-semibold text-amber-900 hover:bg-amber-50 disabled:opacity-60"
            >
              Faltou
            </button>
            <button
              type="button"
              disabled={isBusy}
              onClick={() => {
                void handleTransition(encounter, "CANCELLED");
              }}
              className="inline-flex h-8 items-center justify-center rounded-lg border border-red-200 bg-white px-2.5 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-60"
            >
              Cancelar
            </button>
          </div>
        )}

        {canViewDocs && (
          <div className="mt-2.5 border-t border-slate-100 pt-2">
            <button
              type="button"
              aria-expanded={isDocsOpen}
              onClick={() => {
                void toggleEncounterDocuments(encounter.id);
              }}
              className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84] ${
                isDocsOpen
                  ? "border-[#1E7A84] bg-[#263547] text-white"
                  : "border-[#C3E7EC] bg-[#E6F6F8] text-[#263547] hover:bg-[#D5EFF3]"
              }`}
            >
              <DocumentIcon />
              <span>Documentos</span>
            </button>
            {renderDocumentsPopover(encounter.id, encounter.patientDisplayName)}
          </div>
        )}

        {isReassigningThis && reassignDraft !== null && (
          <form
            onSubmit={(event) => {
              void handleReassignSubmit(event);
            }}
            className="mt-2.5 space-y-2 rounded-lg border border-[#C3E7EC] bg-[#E6F6F8]/60 p-2.5"
          >
            <p className="text-xs font-bold text-[#263547]">
              Reencaminhar atendimento
            </p>

            <div>
              <label
                htmlFor={`reassign-prof-${encounter.id}`}
                className="mb-1 block text-[11px] font-semibold text-slate-700"
              >
                Profissional
              </label>
              <select
                id={`reassign-prof-${encounter.id}`}
                value={reassignDraft.professionalId}
                onChange={(event) => {
                  const nextProfId = event.target.value;
                  const prof = catalog.professionals.find((p) => p.id === nextProfId);
                  setReassignDraft((prev) =>
                    prev === null
                      ? null
                      : {
                          ...prev,
                          professionalId: nextProfId,
                          roomId: prof?.defaultRoomId ?? prev.roomId,
                        },
                  );
                }}
                className="block h-8 w-full rounded-lg border border-slate-300 bg-white px-2 text-xs text-slate-900"
              >
                {catalog.professionals.map((prof) => (
                  <option key={prof.id} value={prof.id}>
                    {prof.displayName}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label
                  htmlFor={`reassign-room-${encounter.id}`}
                  className="mb-1 block text-[11px] font-semibold text-slate-700"
                >
                  Consultório
                </label>
                <select
                  id={`reassign-room-${encounter.id}`}
                  value={reassignDraft.roomId}
                  onChange={(event) =>
                    setReassignDraft((prev) =>
                      prev === null ? null : { ...prev, roomId: event.target.value },
                    )
                  }
                  className="block h-8 w-full rounded-lg border border-slate-300 bg-white px-2 text-xs text-slate-900"
                >
                  {catalog.rooms.map((room) => (
                    <option key={room.id} value={room.id}>
                      {room.namePt}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor={`reassign-priority-${encounter.id}`}
                  className="mb-1 block text-[11px] font-semibold text-slate-700"
                >
                  Prioridade
                </label>
                <select
                  id={`reassign-priority-${encounter.id}`}
                  value={reassignDraft.priorityLevel}
                  onChange={(event) => {
                    const next = event.target.value;
                    if ((ENCOUNTER_PRIORITIES as readonly string[]).includes(next)) {
                      setReassignDraft((prev) =>
                        prev === null
                          ? null
                          : { ...prev, priorityLevel: next as EncounterPriority },
                      );
                    }
                  }}
                  className="block h-8 w-full rounded-lg border border-slate-300 bg-white px-2 text-xs text-slate-900"
                >
                  {ENCOUNTER_PRIORITIES.map((priority) => (
                    <option key={priority} value={priority}>
                      {PRIORITY_LABELS[priority]}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex items-center justify-end gap-1.5 pt-1">
              <button
                type="button"
                onClick={() => setReassignDraft(null)}
                disabled={isBusy}
                className="inline-flex h-8 items-center rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={isBusy}
                className="inline-flex h-8 items-center rounded-lg bg-[#263547] px-3 text-xs font-semibold text-white hover:bg-[#1B2735] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84] disabled:opacity-60"
              >
                {isBusy ? "Salvando..." : "Confirmar"}
              </button>
            </div>
          </form>
        )}
      </article>
    );
  }

  return (
    <section aria-label="Sala de espera e encaminhamento" className="space-y-3.5">
      {/* Slim single-row toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-[#C3E7EC] bg-white px-3.5 py-2.5 shadow-xs">
        <div className="flex flex-wrap items-center gap-2.5">
          <div>
            <label htmlFor="queue-professional-filter" className="sr-only">
              Filtrar fila por profissional
            </label>
            <select
              id="queue-professional-filter"
              value={professionalFilter}
              onChange={(event) => setProfessionalFilter(event.target.value)}
              className="h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-sm text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#1E7A84]/20"
            >
              <option value="">Todos os profissionais</option>
              {catalog.professionals.map((prof) => (
                <option key={prof.id} value={prof.id}>
                  {prof.displayName}
                </option>
              ))}
            </select>
          </div>

          <div
            aria-label="Resumo da fila ao vivo"
            className="flex flex-wrap items-center gap-1.5 text-xs font-semibold tabular-nums"
          >
            <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-amber-900">
              <span>Aguardando</span>
              <span className="font-bold">{waitingItems.length}</span>
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-sky-200 bg-sky-50 px-2.5 py-1 text-sky-900">
              <span>Chamado</span>
              <span className="font-bold">{calledItems.length}</span>
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#C3E7EC] bg-[#E6F6F8] px-2.5 py-1 text-[#263547]">
              <span>Em Atendimento</span>
              <span className="font-bold">{inProgressItems.length}</span>
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              void fetchEncounters(false);
              void fetchPendingReferrals();
            }}
            className="inline-flex h-9 items-center rounded-lg border border-[#C3E7EC] bg-white px-3 text-sm font-semibold text-[#263547] transition-colors hover:bg-[#E6F6F8] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84]"
          >
            Atualizar
          </button>

          <button
            type="button"
            onClick={openWalkInModal}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#263547] px-3.5 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-[#1B2735] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84] focus-visible:ring-offset-1"
          >
            <span aria-hidden="true">+</span>
            <span>Check-in Avulso</span>
          </button>
        </div>
      </div>

      {banner !== null && (
        <div
          role={banner.tone === "success" ? "status" : "alert"}
          className={`flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-sm font-medium ${
            banner.tone === "success"
              ? "border-emerald-200 bg-emerald-50 text-emerald-900"
              : banner.tone === "warning"
                ? "border-amber-300 bg-amber-50 text-amber-950"
                : "border-red-200 bg-red-50 text-red-800"
          }`}
        >
          <span>{banner.text}</span>
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="text-xs font-semibold underline"
          >
            Fechar
          </button>
        </div>
      )}

      {loadError !== null && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm font-medium text-red-800"
        >
          {loadError}
        </div>
      )}

      {pendingReferrals.length > 0 && (
        <section
          aria-label="Solicitações dos Consultórios"
          className="overflow-hidden rounded-xl border border-[#9ED8DF] bg-[#E6F6F8]/55 shadow-xs"
        >
          <div className="flex items-center justify-between gap-2 border-b border-[#C3E7EC] bg-[#E6F6F8] px-3.5 py-2">
            <h2 className="text-xs font-bold uppercase tracking-wide text-[#263547]">
              Solicitações dos Consultórios
            </h2>
            <span className="inline-flex min-w-6 items-center justify-center rounded-full bg-[#263547] px-2 py-0.5 text-[11px] font-bold tabular-nums text-white">
              {pendingReferrals.length}
            </span>
          </div>

          <div className="divide-y divide-[#C3E7EC]/70 bg-white">
            {pendingReferrals.map((referral) => {
              const isBusyRef = busyReferralId === referral.id;
              const isSameDayReferral =
                referral.kind === "INTERNAL_REFERRAL" && referral.urgency === "SAME_DAY";
              const kindBadgeLabel =
                referral.kind === "INTERNAL_REFERRAL"
                  ? isSameDayReferral
                    ? "Encaminhamento hoje"
                    : "Encaminhamento"
                  : referral.suggestedDays !== null
                    ? `Retorno em ${referral.suggestedDays} ${referral.suggestedDays === 1 ? "dia" : "dias"}`
                    : "Sugestão de retorno";

              const targetParts: string[] = [];
              if (referral.targetSpecialtyName !== null) {
                targetParts.push(referral.targetSpecialtyName);
              }
              if (referral.targetProfessionalName !== null) {
                targetParts.push(referral.targetProfessionalName);
              }

              return (
                <div
                  key={referral.id}
                  className="flex flex-col gap-2 px-3.5 py-2.5 transition-colors hover:bg-[#E6F6F8]/30 lg:flex-row lg:items-center lg:justify-between"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
                          isSameDayReferral
                            ? "border-amber-300 bg-amber-50 text-amber-900"
                            : "border-[#C3E7EC] bg-[#E6F6F8] text-[#1E7A84]"
                        }`}
                      >
                        {kindBadgeLabel}
                      </span>
                      <span className="text-sm font-bold text-[#263547]">
                        {referral.patientDisplayName}
                      </span>
                      <span className="text-xs text-slate-600">
                        • De{" "}
                        <strong className="font-semibold text-slate-800">
                          {referral.fromProfessionalName}
                        </strong>
                        {targetParts.length > 0 && (
                          <>
                            {" → "}
                            <strong className="font-semibold text-[#1E7A84]">
                              {targetParts.join(" / ")}
                            </strong>
                          </>
                        )}
                      </span>
                    </div>

                    {referral.notes !== null && referral.notes.length > 0 && (
                      <p className="truncate text-xs text-slate-600">
                        Obs.: {referral.notes}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 lg:shrink-0">
                    {referral.kind === "INTERNAL_REFERRAL" && (
                      <button
                        type="button"
                        disabled={isBusyRef}
                        onClick={() => openWalkInFromReferral(referral)}
                        className="inline-flex h-8 items-center justify-center rounded-lg bg-[#263547] px-3 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[#1B2735] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84] disabled:opacity-60"
                      >
                        Encaminhar Agora
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={isBusyRef}
                      onClick={() => setSchedulingReferral(referral)}
                      className={`inline-flex h-8 items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-semibold shadow-xs transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84] disabled:opacity-60 ${
                        referral.kind === "RETURN_SUGGESTION" ||
                        referral.urgency === "SCHEDULED"
                          ? "bg-[#1E7A84] text-white hover:bg-[#17626A]"
                          : "border border-[#1E7A84] bg-[#E6F6F8] text-[#1E7A84] hover:bg-[#D5EFF3] hover:text-[#263547]"
                      }`}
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
                      <span>Agendar Horário</span>
                    </button>
                    <button
                      type="button"
                      disabled={isBusyRef}
                      onClick={() => {
                        void handleResolveReferral(referral, "SCHEDULED");
                      }}
                      className="inline-flex h-8 items-center justify-center rounded-lg border border-[#C3E7EC] bg-white px-2.5 text-xs font-semibold text-[#263547] transition-colors hover:bg-[#E6F6F8] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84] disabled:opacity-60"
                    >
                      Já Agendado
                    </button>
                    <button
                      type="button"
                      disabled={isBusyRef}
                      onClick={() => {
                        void handleResolveReferral(referral, "DISMISSED");
                      }}
                      className="inline-flex h-8 items-center justify-center rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900 disabled:opacity-60"
                    >
                      Dispensar
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      <div className="grid gap-3.5 lg:grid-cols-3">
        {/* Coluna 1: Aguardando */}
        <div className="flex flex-col rounded-xl border border-slate-200 bg-slate-100/70 p-3">
          <div className="mb-2.5 flex items-center justify-between">
            <h2 className="text-xs font-bold uppercase tracking-wide text-slate-800">
              Aguardando
            </h2>
            <span className="inline-flex min-w-6 items-center justify-center rounded-full bg-amber-100 px-2 py-0.5 text-xs font-bold tabular-nums text-amber-900">
              {waitingItems.length}
            </span>
          </div>

          <div className="space-y-2.5">
            {isLoading && encounters.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-500">
                Carregando fila...
              </p>
            ) : waitingItems.length === 0 ? (
              <p className="rounded-lg border border-dashed border-slate-300 bg-white/70 px-3 py-6 text-center text-xs text-slate-500">
                Nenhum paciente aguardando na sala de espera.
              </p>
            ) : (
              waitingItems.map(renderEncounterCard)
            )}
          </div>
        </div>

        {/* Coluna 2: Chamado */}
        <div className="flex flex-col rounded-xl border border-sky-200 bg-sky-50/50 p-3">
          <div className="mb-2.5 flex items-center justify-between">
            <h2 className="text-xs font-bold uppercase tracking-wide text-sky-950">
              Chamado
            </h2>
            <span className="inline-flex min-w-6 items-center justify-center rounded-full bg-sky-200/80 px-2 py-0.5 text-xs font-bold tabular-nums text-sky-950">
              {calledItems.length}
            </span>
          </div>

          <div className="space-y-2.5">
            {calledItems.length === 0 ? (
              <p className="rounded-lg border border-dashed border-sky-200 bg-white/70 px-3 py-6 text-center text-xs text-slate-500">
                Nenhum paciente chamado no momento.
              </p>
            ) : (
              calledItems.map(renderEncounterCard)
            )}
          </div>
        </div>

        {/* Coluna 3: Em Atendimento */}
        <div className="flex flex-col rounded-xl border border-[#C3E7EC] bg-[#E6F6F8]/60 p-3">
          <div className="mb-2.5 flex items-center justify-between">
            <h2 className="text-xs font-bold uppercase tracking-wide text-[#263547]">
              Em Atendimento
            </h2>
            <span className="inline-flex min-w-6 items-center justify-center rounded-full bg-[#9ED8DF]/60 px-2 py-0.5 text-xs font-bold tabular-nums text-[#263547]">
              {inProgressItems.length}
            </span>
          </div>

          <div className="space-y-2.5">
            {inProgressItems.length === 0 ? (
              <p className="rounded-lg border border-dashed border-[#C3E7EC] bg-white/70 px-3 py-6 text-center text-xs text-slate-500">
                Nenhum paciente em atendimento neste momento.
              </p>
            ) : (
              inProgressItems.map(renderEncounterCard)
            )}
          </div>
        </div>
      </div>

      {/* Slim collapsible bar: Finalizados hoje */}
      <div className="overflow-hidden rounded-xl border border-[#C3E7EC] bg-white shadow-xs">
        <button
          type="button"
          onClick={() => setShowFinished((prev) => !prev)}
          aria-expanded={showFinished}
          className="flex w-full items-center justify-between px-4 py-2.5 text-left text-sm font-semibold text-[#263547] transition-colors hover:bg-[#E6F6F8]/50"
        >
          <span className="tabular-nums">Finalizados hoje ({finishedItems.length})</span>
          <span className="inline-flex items-center gap-1 text-xs font-medium text-[#1E7A84]">
            <span>{showFinished ? "Ocultar" : "Mostrar"}</span>
            <ChevronIcon expanded={showFinished} />
          </span>
        </button>

        {showFinished && (
          <div className="divide-y divide-slate-100 border-t border-[#C3E7EC]/80">
            {finishedItems.length === 0 ? (
              <p className="px-4 py-5 text-center text-xs text-slate-500">
                Nenhum atendimento finalizado, cancelado ou faltoso hoje.
              </p>
            ) : (
              finishedItems.map((item) => {
                const isFinished = item.status === "FINISHED";
                const isDocsOpen = openDocsEncounterId === item.id;
                return (
                  <div key={item.id} className="px-4 py-2.5 text-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-bold tabular-nums text-slate-500">
                          {item.queueNumber}
                        </span>
                        <span className="font-semibold text-[#263547]">
                          {item.patientDisplayName}
                        </span>
                        <span className="text-xs text-slate-500">
                          • {item.professionalName} ({item.roomName})
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <span className="tabular-nums text-xs text-slate-500">
                          Check-in {formatTimeBahia(item.checkedInAt)}
                        </span>
                        <span
                          className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                            isFinished
                              ? "bg-emerald-50 text-emerald-800"
                              : item.status === "NO_SHOW"
                                ? "bg-amber-50 text-amber-800"
                                : "bg-slate-100 text-slate-600"
                          }`}
                        >
                          {ENCOUNTER_STATUS_LABELS[item.status]}
                        </span>
                        {isFinished && (
                          <button
                            type="button"
                            aria-expanded={isDocsOpen}
                            onClick={() => {
                              void toggleEncounterDocuments(item.id);
                            }}
                            className={`inline-flex h-7 items-center gap-1 rounded-lg border px-2.5 text-xs font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84] ${
                              isDocsOpen
                                ? "border-[#1E7A84] bg-[#263547] text-white"
                                : "border-[#C3E7EC] bg-[#E6F6F8] text-[#263547] hover:bg-[#D5EFF3]"
                            }`}
                          >
                            <DocumentIcon />
                            <span>Documentos</span>
                          </button>
                        )}
                      </div>
                    </div>

                    {isFinished && renderDocumentsPopover(item.id, item.patientDisplayName)}
                  </div>
                );
              })
            )}
          </div>
        )}
      </div>

      {/* Modal: Check-in Avulso */}
      {isWalkInModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="walk-in-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[1px]"
        >
          <div className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-2xl border border-[#C3E7EC] bg-white shadow-xl">
            <div className="sticky top-0 z-10 flex items-center justify-between border-b border-[#C3E7EC] bg-[#E6F6F8]/60 px-5 py-3.5">
              <div>
                <h2
                  id="walk-in-modal-title"
                  className="text-base font-bold text-[#263547]"
                >
                  Check-in Avulso
                </h2>
                <p className="text-xs text-slate-600">
                  Coloque o paciente diretamente na sala de espera sem agendamento prévio.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setIsWalkInModalOpen(false);
                  setResolvingReferralId(null);
                }}
                disabled={isSubmittingWalkIn}
                aria-label="Fechar modal"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#263547]/70 hover:bg-[#E6F6F8] hover:text-[#263547]"
              >
                <CloseIcon />
              </button>
            </div>

            <form
              onSubmit={(event) => {
                void handleCreateWalkIn(event);
              }}
              className="space-y-4 p-5"
              noValidate
            >
              {walkInError !== null && (
                <div
                  role="alert"
                  className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm font-medium text-red-800"
                >
                  {walkInError}
                </div>
              )}

              <div>
                <label
                  htmlFor="walkin-patient-search"
                  className="mb-1 block text-sm font-semibold text-slate-800"
                >
                  Paciente *
                </label>
                <input
                  id="walkin-patient-search"
                  type="search"
                  value={patientSearchTerm}
                  onChange={(event) => setPatientSearchTerm(event.target.value)}
                  placeholder="Buscar por nome, nome social, CPF ou telefone..."
                  className="block h-10 w-full rounded-lg border border-slate-300 px-3 text-sm text-slate-900 focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#1E7A84]/20"
                />

                {selectedPatientLabel.length > 0 && (
                  <p className="mt-1.5 text-xs font-semibold text-[#1E7A84]">
                    Selecionado: {selectedPatientLabel}
                  </p>
                )}

                <div className="mt-2 max-h-36 divide-y divide-slate-200 overflow-y-auto rounded-lg border border-slate-200 bg-slate-50/70">
                  {isSearchingPatients ? (
                    <p className="px-3 py-2 text-xs text-slate-500">
                      Buscando pacientes...
                    </p>
                  ) : patientResults.length === 0 ? (
                    <p className="px-3 py-2 text-xs text-slate-500">
                      Nenhum paciente encontrado.
                    </p>
                  ) : (
                    patientResults.map((patient) => {
                      const label = getPatientDisplayName(patient);
                      const age = calculateAgeYears(patient.birthDate);
                      const isSelected = walkInForm.patientId === patient.id;
                      return (
                        <button
                          key={patient.id}
                          type="button"
                          onClick={() => handleSelectWalkInPatient(patient)}
                          className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs transition-colors ${
                            isSelected
                              ? "bg-[#E6F6F8] font-semibold text-[#263547]"
                              : "text-slate-700 hover:bg-white"
                          }`}
                        >
                          <span className="flex items-center gap-1.5 truncate">
                            <span className="truncate">{label}</span>
                            {age >= 60 && (
                              <span className="inline-flex shrink-0 rounded-full border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-amber-800">
                                {age} anos
                              </span>
                            )}
                          </span>
                          <span className="shrink-0 tabular-nums text-slate-500">
                            {patient.cpf ?? patient.phone}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>

              <div className="grid gap-3.5 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="walkin-professional"
                    className="mb-1 block text-sm font-semibold text-slate-800"
                  >
                    Profissional *
                  </label>
                  <select
                    id="walkin-professional"
                    value={walkInForm.professionalId}
                    onChange={(event) =>
                      handleWalkInProfessionalChange(event.target.value)
                    }
                    className="block h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#1E7A84]/20"
                  >
                    {catalog.professionals.map((prof) => (
                      <option key={prof.id} value={prof.id}>
                        {prof.displayName}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="walkin-specialty"
                    className="mb-1 block text-sm font-semibold text-slate-800"
                  >
                    Especialidade *
                  </label>
                  <select
                    id="walkin-specialty"
                    value={walkInForm.specialtyId}
                    onChange={(event) =>
                      setWalkInForm((prev) => ({
                        ...prev,
                        specialtyId: event.target.value,
                      }))
                    }
                    className="block h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#1E7A84]/20"
                  >
                    {walkInSpecialties.map((spec) => (
                      <option key={spec.id} value={spec.id}>
                        {spec.namePt}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="walkin-room"
                    className="mb-1 block text-sm font-semibold text-slate-800"
                  >
                    Consultório / Sala *
                  </label>
                  <select
                    id="walkin-room"
                    value={walkInForm.roomId}
                    onChange={(event) =>
                      setWalkInForm((prev) => ({
                        ...prev,
                        roomId: event.target.value,
                      }))
                    }
                    className="block h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#1E7A84]/20"
                  >
                    {catalog.rooms.map((room) => (
                      <option key={room.id} value={room.id}>
                        {room.namePt}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="walkin-priority"
                    className="mb-1 block text-sm font-semibold text-slate-800"
                  >
                    Prioridade *
                  </label>
                  <select
                    id="walkin-priority"
                    value={walkInForm.priorityLevel}
                    onChange={(event) => {
                      const next = event.target.value;
                      if ((ENCOUNTER_PRIORITIES as readonly string[]).includes(next)) {
                        setAutoSuggestedPriority60Plus(false);
                        setWalkInForm((prev) => ({
                          ...prev,
                          priorityLevel: next as EncounterPriority,
                        }));
                      }
                    }}
                    className="block h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#1E7A84]/20"
                  >
                    {ENCOUNTER_PRIORITIES.map((priority) => (
                      <option key={priority} value={priority}>
                        {PRIORITY_LABELS[priority]}
                      </option>
                    ))}
                  </select>
                  {autoSuggestedPriority60Plus && (
                    <p className="mt-1 text-[11px] font-medium text-amber-800">
                      Prioridade legal sugerida automaticamente (paciente 60+).
                    </p>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-[#C3E7EC] pt-4">
                <button
                  type="button"
                  onClick={() => {
                    setIsWalkInModalOpen(false);
                    setResolvingReferralId(null);
                  }}
                  disabled={isSubmittingWalkIn}
                  className="inline-flex h-9 items-center rounded-lg border border-[#C3E7EC] bg-white px-4 text-sm font-semibold text-[#263547] hover:bg-[#E6F6F8]"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingWalkIn}
                  className="inline-flex h-9 items-center rounded-lg bg-[#263547] px-4 text-sm font-semibold text-white shadow-xs hover:bg-[#1B2735] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84] focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {isSubmittingWalkIn ? "Enviando..." : "Confirmar Check-in"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {schedulingReferral !== null && (
        <QuickScheduleModal
          open={true}
          onClose={() => setSchedulingReferral(null)}
          patientId={schedulingReferral.patientId}
          patientName={schedulingReferral.patientDisplayName}
          defaultDate={
            schedulingReferral.suggestedDays !== null &&
            schedulingReferral.suggestedDays > 0
              ? addDaysToIsoDate(
                  getTodayBahiaDateString(),
                  schedulingReferral.suggestedDays,
                )
              : getTodayBahiaDateString()
          }
          {...(schedulingReferral.targetProfessionalId !== null
            ? { defaultProfessionalId: schedulingReferral.targetProfessionalId }
            : schedulingReferral.kind === "RETURN_SUGGESTION"
              ? { defaultProfessionalId: schedulingReferral.fromProfessionalId }
              : {})}
          {...(schedulingReferral.targetSpecialtyId !== null
            ? { defaultSpecialtyId: schedulingReferral.targetSpecialtyId }
            : {})}
          referralId={schedulingReferral.id}
          title={
            schedulingReferral.kind === "RETURN_SUGGESTION"
              ? "Agendar Retorno Solicitado"
              : "Agendar Encaminhamento"
          }
          onScheduled={(result) => {
            setBanner({
              tone: "success",
              text: `Agendamento confirmado para ${schedulingReferral.patientDisplayName} em ${formatShortDatePtBr(result.date)} às ${result.startLabel} (${result.professionalName}).`,
            });
            setSchedulingReferral(null);
            void fetchPendingReferrals();
          }}
        />
      )}
    </section>
  );
}
