"use client";

import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import { ENCOUNTER_PRIORITIES } from "@/db/schema/enums";
import type { EncounterPriority, EncounterStatus } from "@/db/schema/enums";
import {
  calculateElapsedMinutes,
  ENCOUNTER_STATUS_LABELS,
  encountersListResponseSchema,
  formatElapsedMinutesPtBr,
  formatTimeBahia,
  getPatientDisplayName,
  parseApiError,
  patientsListResponseSchema,
  PRIORITY_BADGE_STYLES,
  PRIORITY_LABELS,
} from "./types";
import type {
  ClinicCatalogDto,
  EncounterQueueItemDto,
  PatientListItemDto,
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

function getWaitTimeBadgeClasses(minutes: number): string {
  if (minutes >= 30) {
    return "bg-red-50 text-red-800 border-red-200";
  }
  if (minutes >= 15) {
    return "bg-amber-50 text-amber-900 border-amber-200";
  }
  return "bg-emerald-50 text-emerald-800 border-emerald-200";
}

function getPriorityIcon(priority: EncounterPriority): string {
  switch (priority) {
    case "URGENT":
      return "▲";
    case "PRIORITY_LEGAL":
      return "★";
    case "NORMAL":
      return "•";
  }
}

export function QueueBoard({ catalog, refreshSignal = 0 }: QueueBoardProps) {
  const [encounters, setEncounters] = useState<EncounterQueueItemDto[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [sseConnected, setSseConnected] = useState(false);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [professionalFilter, setProfessionalFilter] = useState<string>("");
  const [showFinished, setShowFinished] = useState(false);

  const [banner, setBanner] = useState<{
    readonly tone: "success" | "warning" | "error";
    readonly text: string;
  } | null>(null);

  const [busyEncounterId, setBusyEncounterId] = useState<string | null>(null);
  const [reassignDraft, setReassignDraft] = useState<ReassignDraft | null>(null);

  // Quick Walk-in Check-in Modal
  const [isWalkInModalOpen, setIsWalkInModalOpen] = useState(false);
  const [patientSearchTerm, setPatientSearchTerm] = useState("");
  const [patientResults, setPatientResults] = useState<PatientListItemDto[]>([]);
  const [isSearchingPatients, setIsSearchingPatients] = useState(false);
  const [selectedPatientLabel, setSelectedPatientLabel] = useState("");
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

  useEffect(() => {
    void fetchEncounters(false);
  }, [fetchEncounters, refreshSignal]);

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
    };

    eventSource.onopen = () => {
      setSseConnected(true);
    };

    eventSource.onerror = () => {
      setSseConnected(false);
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
      setSseConnected(false);
    };
  }, [fetchEncounters]);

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

  function openWalkInModal(): void {
    const defaultProf =
      catalog.professionals.find((prof) => prof.id === professionalFilter) ??
      catalog.professionals[0];
    setPatientSearchTerm("");
    setSelectedPatientLabel("");
    setWalkInError(null);
    setWalkInForm({
      patientId: "",
      professionalId: defaultProf?.id ?? "",
      specialtyId: defaultProf?.specialtyIds[0] ?? catalog.specialties[0]?.id ?? "",
      roomId: defaultProf?.defaultRoomId ?? catalog.rooms[0]?.id ?? "",
      priorityLevel: "NORMAL",
    });
    setIsWalkInModalOpen(true);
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

      setIsWalkInModalOpen(false);
      setBanner({
        tone: "success",
        text: `Check-in avulso realizado para ${selectedPatientLabel || "o paciente"} (${PRIORITY_LABELS[walkInForm.priorityLevel]}).`,
      });
      await fetchEncounters(true);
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
        text: "Encaminhamento atualizado com sucesso. A fila do profissional foi notificada em tempo real.",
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

  function renderEncounterCard(encounter: EncounterQueueItemDto) {
    const elapsedMinutes = calculateElapsedMinutes(encounter.checkedInAt, nowMs);
    const canModify =
      encounter.status === "WAITING" || encounter.status === "CALLED";
    const isReassigningThis = reassignDraft?.encounterId === encounter.id;
    const isBusy = busyEncounterId === encounter.id;

    return (
      <article
        key={encounter.id}
        className="rounded-xl border border-[#C3E7EC]/80 bg-white p-4 shadow-xs transition-shadow hover:shadow-sm"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center rounded-md bg-[#263547] px-2 py-0.5 font-mono text-xs font-bold text-white">
              {encounter.queueNumber}
            </span>
            <span
              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${PRIORITY_BADGE_STYLES[encounter.priorityLevel]}`}
            >
              <span aria-hidden="true">{getPriorityIcon(encounter.priorityLevel)}</span>
              <span>{PRIORITY_LABELS[encounter.priorityLevel]}</span>
            </span>
          </div>

          <span
            className={`inline-flex shrink-0 items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${getWaitTimeBadgeClasses(elapsedMinutes)}`}
          >
            {formatElapsedMinutesPtBr(elapsedMinutes)}
          </span>
        </div>

        <h3 className="mt-2.5 text-base font-bold text-[#263547]">
          {encounter.patientDisplayName}
        </h3>

        <div className="mt-1.5 space-y-0.5 text-xs text-slate-600">
          <p className="font-medium text-slate-800">{encounter.professionalName}</p>
          <p>
            {encounter.specialtyName} •{" "}
            <span className="font-semibold text-[#1E7A84]">{encounter.roomName}</span>
          </p>
          <p className="text-slate-500">
            Check-in às {formatTimeBahia(encounter.checkedInAt)}
            {encounter.calledAt !== null &&
              ` • Chamado às ${formatTimeBahia(encounter.calledAt)}`}
            {encounter.startedAt !== null &&
              ` • Iniciado às ${formatTimeBahia(encounter.startedAt)}`}
          </p>
        </div>

        {canModify && !isReassigningThis && (
          <div className="mt-3.5 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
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
              className="inline-flex min-h-9 flex-1 items-center justify-center rounded-lg border border-[#C3E7EC] bg-[#E6F6F8] px-3 py-1.5 text-xs font-semibold text-[#263547] transition-colors hover:bg-[#D5EFF3] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84] disabled:opacity-60"
            >
              Encaminhar / Reencaminhar
            </button>
            <button
              type="button"
              disabled={isBusy}
              onClick={() => {
                void handleTransition(encounter, "NO_SHOW");
              }}
              className="inline-flex min-h-9 items-center justify-center rounded-lg border border-amber-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-50 disabled:opacity-60"
            >
              Faltou
            </button>
            <button
              type="button"
              disabled={isBusy}
              onClick={() => {
                void handleTransition(encounter, "CANCELLED");
              }}
              className="inline-flex min-h-9 items-center justify-center rounded-lg border border-red-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-60"
            >
              Cancelar
            </button>
          </div>
        )}

        {isReassigningThis && reassignDraft !== null && (
          <form
            onSubmit={(event) => {
              void handleReassignSubmit(event);
            }}
            className="mt-3.5 space-y-2.5 rounded-xl border border-[#C3E7EC] bg-[#E6F6F8]/60 p-3"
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
                className="block min-h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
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
                  className="block min-h-9 w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900"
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
                  className="block min-h-9 w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900"
                >
                  {ENCOUNTER_PRIORITIES.map((priority) => (
                    <option key={priority} value={priority}>
                      {PRIORITY_LABELS[priority]}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setReassignDraft(null)}
                disabled={isBusy}
                className="inline-flex min-h-8 items-center rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={isBusy}
                className="inline-flex min-h-8 items-center rounded-lg bg-[#263547] px-3 py-1 text-xs font-semibold text-white hover:bg-[#1B2735] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84] disabled:opacity-60"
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
    <section aria-label="Sala de espera e encaminhamento" className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#C3E7EC] bg-white p-4 shadow-xs">
        <div className="flex flex-wrap items-center gap-3">
          <span
            className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-semibold ${
              sseConnected
                ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                : "border-amber-200 bg-amber-50 text-amber-900"
            }`}
          >
            <span
              aria-hidden="true"
              className={`h-2 w-2 rounded-full ${
                sseConnected ? "bg-emerald-500 animate-pulse" : "bg-amber-500"
              }`}
            />
            <span>
              {sseConnected
                ? "Tempo real conectado"
                : "Reconectando tempo real..."}
            </span>
          </span>

          <div>
            <label htmlFor="queue-professional-filter" className="sr-only">
              Filtrar fila por profissional
            </label>
            <select
              id="queue-professional-filter"
              value={professionalFilter}
              onChange={(event) => setProfessionalFilter(event.target.value)}
              className="min-h-10 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#1E7A84]/20"
            >
              <option value="">Todos os profissionais</option>
              {catalog.professionals.map((prof) => (
                <option key={prof.id} value={prof.id}>
                  {prof.displayName}
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            onClick={() => {
              void fetchEncounters(false);
            }}
            className="inline-flex min-h-10 items-center rounded-lg border border-[#C3E7EC] bg-white px-3.5 py-2 text-sm font-semibold text-[#263547] transition-colors hover:bg-[#E6F6F8] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84]"
          >
            Atualizar
          </button>
        </div>

        <button
          type="button"
          onClick={openWalkInModal}
          className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-[#263547] px-4 py-2 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-[#1B2735] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84] focus-visible:ring-offset-2"
        >
          <span aria-hidden="true">+</span>
          <span>Check-in Avulso</span>
        </button>
      </div>

      {banner !== null && (
        <div
          role={banner.tone === "success" ? "status" : "alert"}
          className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm font-medium ${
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
          className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-800"
        >
          {loadError}
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-3">
        {/* Coluna 1: Aguardando */}
        <div className="flex flex-col rounded-2xl border border-slate-200 bg-slate-100/70 p-4">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-bold uppercase tracking-wide text-slate-800">
              Aguardando
            </h2>
            <span className="inline-flex min-w-7 items-center justify-center rounded-full bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-900">
              {waitingItems.length}
            </span>
          </div>

          <div className="space-y-3">
            {isLoading && encounters.length === 0 ? (
              <p className="py-8 text-center text-xs text-slate-500">
                Carregando fila...
              </p>
            ) : waitingItems.length === 0 ? (
              <p className="rounded-xl border border-dashed border-slate-300 bg-white/70 px-4 py-8 text-center text-xs text-slate-500">
                Nenhum paciente aguardando na sala de espera.
              </p>
            ) : (
              waitingItems.map(renderEncounterCard)
            )}
          </div>
        </div>

        {/* Coluna 2: Chamado */}
        <div className="flex flex-col rounded-2xl border border-sky-200 bg-sky-50/50 p-4">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-bold uppercase tracking-wide text-sky-950">
              Chamado
            </h2>
            <span className="inline-flex min-w-7 items-center justify-center rounded-full bg-sky-200/80 px-2 py-0.5 text-xs font-bold text-sky-950">
              {calledItems.length}
            </span>
          </div>

          <div className="space-y-3">
            {calledItems.length === 0 ? (
              <p className="rounded-xl border border-dashed border-sky-200 bg-white/70 px-4 py-8 text-center text-xs text-slate-500">
                Nenhum paciente chamado no momento.
              </p>
            ) : (
              calledItems.map(renderEncounterCard)
            )}
          </div>
        </div>

        {/* Coluna 3: Em Atendimento */}
        <div className="flex flex-col rounded-2xl border border-[#C3E7EC] bg-[#E6F6F8]/60 p-4">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-bold uppercase tracking-wide text-[#263547]">
              Em Atendimento
            </h2>
            <span className="inline-flex min-w-7 items-center justify-center rounded-full bg-[#9ED8DF]/60 px-2 py-0.5 text-xs font-bold text-[#263547]">
              {inProgressItems.length}
            </span>
          </div>

          <div className="space-y-3">
            {inProgressItems.length === 0 ? (
              <p className="rounded-xl border border-dashed border-[#C3E7EC] bg-white/70 px-4 py-8 text-center text-xs text-slate-500">
                Nenhum paciente em atendimento neste momento.
              </p>
            ) : (
              inProgressItems.map(renderEncounterCard)
            )}
          </div>
        </div>
      </div>

      {/* Collapsible: Finalizados hoje */}
      <div className="overflow-hidden rounded-2xl border border-[#C3E7EC] bg-white shadow-xs">
        <button
          type="button"
          onClick={() => setShowFinished((prev) => !prev)}
          aria-expanded={showFinished}
          className="flex w-full items-center justify-between px-5 py-3.5 text-left text-sm font-semibold text-[#263547] transition-colors hover:bg-[#E6F6F8]/50"
        >
          <span>Finalizados hoje ({finishedItems.length})</span>
          <span className="text-xs font-medium text-slate-500">
            {showFinished ? "Ocultar ▲" : "Mostrar ▼"}
          </span>
        </button>

        {showFinished && (
          <div className="border-t border-slate-200 divide-y divide-slate-100">
            {finishedItems.length === 0 ? (
              <p className="px-5 py-6 text-center text-xs text-slate-500">
                Nenhum atendimento finalizado, cancelado ou faltoso hoje.
              </p>
            ) : (
              finishedItems.map((item) => (
                <div
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-sm"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-bold text-slate-500">
                      {item.queueNumber}
                    </span>
                    <span className="font-semibold text-slate-800">
                      {item.patientDisplayName}
                    </span>
                    <span className="text-xs text-slate-500">
                      • {item.professionalName} ({item.roomName})
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-slate-500">
                      Check-in {formatTimeBahia(item.checkedInAt)}
                    </span>
                    <span
                      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                        item.status === "FINISHED"
                          ? "bg-emerald-50 text-emerald-800"
                          : item.status === "NO_SHOW"
                            ? "bg-amber-50 text-amber-800"
                            : "bg-slate-100 text-slate-600"
                      }`}
                    >
                      {ENCOUNTER_STATUS_LABELS[item.status]}
                    </span>
                  </div>
                </div>
              ))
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
            <div className="sticky top-0 z-10 flex items-center justify-between border-b border-[#C3E7EC] bg-[#E6F6F8]/60 px-6 py-4">
              <div>
                <h2
                  id="walk-in-modal-title"
                  className="text-lg font-bold text-[#263547]"
                >
                  Check-in Avulso (Encaminhamento Rápido)
                </h2>
                <p className="text-xs text-slate-600">
                  Coloque o paciente diretamente na sala de espera sem agendamento prévio.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsWalkInModalOpen(false)}
                disabled={isSubmittingWalkIn}
                aria-label="Fechar modal"
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-[#263547]/70 hover:bg-[#E6F6F8] hover:text-[#263547]"
              >
                ✕
              </button>
            </div>

            <form
              onSubmit={(event) => {
                void handleCreateWalkIn(event);
              }}
              className="space-y-4 p-6"
              noValidate
            >
              {walkInError !== null && (
                <div
                  role="alert"
                  className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-800"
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
                  className="block min-h-10 w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#1E7A84]/20"
                />

                {selectedPatientLabel.length > 0 && (
                  <p className="mt-1.5 text-xs font-semibold text-[#1E7A84]">
                    Selecionado: {selectedPatientLabel}
                  </p>
                )}

                <div className="mt-2 max-h-36 overflow-y-auto rounded-lg border border-slate-200 bg-slate-50/70 divide-y divide-slate-200">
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
                      const isSelected = walkInForm.patientId === patient.id;
                      return (
                        <button
                          key={patient.id}
                          type="button"
                          onClick={() => {
                            setWalkInForm((prev) => ({
                              ...prev,
                              patientId: patient.id,
                            }));
                            setSelectedPatientLabel(label);
                          }}
                          className={`flex w-full items-center justify-between px-3 py-2 text-left text-xs transition-colors ${
                            isSelected
                              ? "bg-[#E6F6F8] font-semibold text-[#263547]"
                              : "text-slate-700 hover:bg-white"
                          }`}
                        >
                          <span>{label}</span>
                          <span className="text-slate-500">
                            {patient.cpf ?? patient.phone}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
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
                    className="block min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#1E7A84]/20"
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
                    className="block min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#1E7A84]/20"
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
                    className="block min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#1E7A84]/20"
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
                        setWalkInForm((prev) => ({
                          ...prev,
                          priorityLevel: next as EncounterPriority,
                        }));
                      }
                    }}
                    className="block min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#1E7A84]/20"
                  >
                    {ENCOUNTER_PRIORITIES.map((priority) => (
                      <option key={priority} value={priority}>
                        {PRIORITY_LABELS[priority]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-3 border-t border-[#C3E7EC] pt-4">
                <button
                  type="button"
                  onClick={() => setIsWalkInModalOpen(false)}
                  disabled={isSubmittingWalkIn}
                  className="inline-flex min-h-10 items-center rounded-lg border border-[#C3E7EC] bg-white px-4 py-2 text-sm font-semibold text-[#263547] hover:bg-[#E6F6F8]"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingWalkIn}
                  className="inline-flex min-h-10 items-center rounded-lg bg-[#263547] px-5 py-2 text-sm font-semibold text-white shadow-xs hover:bg-[#1B2735] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84] focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {isSubmittingWalkIn ? "Enviando..." : "Confirmar Check-in"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </section>
  );
}
