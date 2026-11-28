"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { z } from "zod";
import { hasRole } from "@/lib/auth/roles";
import type { AuthActor } from "@/lib/auth/roles";

const BAHIA_TIMEZONE = "America/Bahia";
const TICK_INTERVAL_MS = 30_000;
const HIGHLIGHT_DURATION_MS = 8_000;

const encounterPrioritySchema = z.enum(["NORMAL", "PRIORITY_LEGAL", "URGENT"]);
type EncounterPriority = z.infer<typeof encounterPrioritySchema>;

const encounterStatusSchema = z.enum([
  "WAITING",
  "CALLED",
  "IN_PROGRESS",
  "FINISHED",
  "CANCELLED",
  "NO_SHOW",
]);
type EncounterStatus = z.infer<typeof encounterStatusSchema>;

const encounterQueueItemSchema = z.object({
  id: z.string().uuid(),
  appointmentId: z.string().uuid().nullable(),
  patientId: z.string().uuid(),
  patientDisplayName: z.string().min(1),
  professionalId: z.string().uuid(),
  professionalName: z.string().min(1),
  specialtyId: z.string().uuid(),
  specialtyCode: z.string().min(1),
  specialtyName: z.string().min(1),
  roomId: z.string().uuid(),
  roomCode: z.string().min(1),
  roomName: z.string().min(1),
  queueNumber: z.string().min(1),
  priorityLevel: encounterPrioritySchema,
  status: encounterStatusSchema,
  checkedInAt: z.string().datetime(),
  calledAt: z.string().datetime().nullable(),
  startedAt: z.string().datetime().nullable(),
  finishedAt: z.string().datetime().nullable(),
  checkedInBy: z.string().uuid(),
  version: z.number().int().positive(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

type EncounterQueueItemDto = z.infer<typeof encounterQueueItemSchema>;

const encountersListResponseSchema = z.object({
  data: z.array(encounterQueueItemSchema),
});

const singleEncounterResponseSchema = z.object({
  data: encounterQueueItemSchema,
});

const apiErrorResponseSchema = z.object({
  code: z.string().optional(),
  detail: z.string().optional(),
  status: z.number().optional(),
});

const sseEventPayloadSchema = z.object({
  type: z.enum(["ENCOUNTER_CREATED", "ENCOUNTER_UPDATED", "ENCOUNTER_REASSIGNED"]),
  encounterId: z.string().uuid(),
  professionalId: z.string().uuid(),
  previousProfessionalId: z.string().uuid().optional(),
  roomId: z.string().uuid(),
  status: encounterStatusSchema,
  version: z.number().int().positive(),
  timestamp: z.string().datetime(),
});

type ConnectionState = "connecting" | "connected" | "reconnecting";

interface AlertBanner {
  readonly kind: "conflict" | "error" | "info";
  readonly message: string;
}

interface NewArrivalNotice {
  readonly encounterId: string;
  readonly patientDisplayName: string;
  readonly queueNumber: string;
  readonly roomName: string;
}

export interface DoctorQueueClientProps {
  readonly actor: AuthActor;
}

const PRIORITY_META: Record<
  EncounterPriority,
  { readonly label: string; readonly badgeClass: string; readonly iconLabel: string }
> = {
  URGENT: {
    label: "Urgência",
    badgeClass: "bg-rose-50 text-rose-800 ring-1 ring-inset ring-rose-200",
    iconLabel: "Prioridade de urgência",
  },
  PRIORITY_LEGAL: {
    label: "Prioritário (Lei)",
    badgeClass: "bg-amber-50 text-amber-800 ring-1 ring-inset ring-amber-200",
    iconLabel: "Prioridade legal",
  },
  NORMAL: {
    label: "Normal",
    badgeClass: "bg-slate-100 text-slate-700 ring-1 ring-inset ring-slate-200",
    iconLabel: "Atendimento normal",
  },
};

const COMPLETED_STATUS_META: Record<
  "FINISHED" | "NO_SHOW" | "CANCELLED",
  { readonly label: string; readonly badgeClass: string }
> = {
  FINISHED: {
    label: "Finalizado",
    badgeClass: "bg-emerald-50 text-emerald-800 ring-1 ring-inset ring-emerald-200",
  },
  NO_SHOW: {
    label: "Não Compareceu",
    badgeClass: "bg-amber-50 text-amber-800 ring-1 ring-inset ring-amber-200",
  },
  CANCELLED: {
    label: "Cancelado",
    badgeClass: "bg-slate-100 text-slate-600 ring-1 ring-inset ring-slate-200",
  },
};

function formatBahiaTime(isoTimestamp: string): string {
  const date = new Date(isoTimestamp);
  if (Number.isNaN(date.getTime())) {
    return "--:--";
  }
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: BAHIA_TIMEZONE,
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

function formatBahiaTodayLabel(nowMs: number): string {
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: BAHIA_TIMEZONE,
    weekday: "long",
    day: "2-digit",
    month: "long",
  }).format(new Date(nowMs));
}

function computeElapsedMinutes(isoTimestamp: string, nowMs: number): number {
  const timestampMs = new Date(isoTimestamp).getTime();
  if (Number.isNaN(timestampMs)) {
    return 0;
  }
  return Math.max(0, Math.floor((nowMs - timestampMs) / 60_000));
}

function formatWaitDuration(minutes: number): string {
  if (minutes < 1) {
    return "agora mesmo";
  }
  if (minutes < 60) {
    return `há ${minutes} min`;
  }
  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;
  if (remainingMinutes === 0) {
    return `há ${hours}h`;
  }
  return `há ${hours}h ${remainingMinutes}min`;
}

function getWaitBadgeClass(minutes: number): string {
  if (minutes >= 30) {
    return "bg-rose-50 text-rose-700 ring-1 ring-inset ring-rose-200";
  }
  if (minutes >= 15) {
    return "bg-amber-50 text-amber-700 ring-1 ring-inset ring-amber-200";
  }
  return "bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-200";
}

function PriorityBadge({ priority }: { readonly priority: EncounterPriority }) {
  const meta = PRIORITY_META[priority];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ${meta.badgeClass}`}
      aria-label={meta.iconLabel}
    >
      {priority === "URGENT" ? (
        <svg
          className="h-3.5 w-3.5 shrink-0"
          viewBox="0 0 20 20"
          fill="currentColor"
          aria-hidden="true"
        >
          <path
            fillRule="evenodd"
            d="M8.485 2.495c.673-1.167 2.357-1.167 3.03 0l6.28 10.875c.673 1.167-.17 2.625-1.516 2.625H3.72c-1.347 0-2.189-1.458-1.515-2.625L8.485 2.495ZM10 6a.75.75 0 0 1 .75.75v3.5a.75.75 0 0 1-1.5 0v-3.5A.75.75 0 0 1 10 6Zm0 9a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z"
            clipRule="evenodd"
          />
        </svg>
      ) : priority === "PRIORITY_LEGAL" ? (
        <svg
          className="h-3.5 w-3.5 shrink-0"
          viewBox="0 0 20 20"
          fill="currentColor"
          aria-hidden="true"
        >
          <path
            fillRule="evenodd"
            d="M10.868 2.884c-.321-.772-1.415-.772-1.736 0l-1.83 4.401-4.753.381c-.833.067-1.171 1.107-.536 1.651l3.62 3.102-1.106 4.637c-.194.813.691 1.456 1.405 1.02L10 15.591l4.069 2.485c.713.436 1.598-.207 1.404-1.02l-1.106-4.637 3.62-3.102c.635-.544.297-1.584-.536-1.65l-4.752-.382-1.831-4.401Z"
            clipRule="evenodd"
          />
        </svg>
      ) : (
        <span className="h-1.5 w-1.5 rounded-full bg-slate-400" aria-hidden="true" />
      )}
      {meta.label}
    </span>
  );
}

export function DoctorQueueClient({ actor }: DoctorQueueClientProps) {
  const [encounters, setEncounters] = useState<readonly EncounterQueueItemDto[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [connectionState, setConnectionState] = useState<ConnectionState>("connecting");
  const [alert, setAlert] = useState<AlertBanner | null>(null);
  const [newArrival, setNewArrival] = useState<NewArrivalNotice | null>(null);
  const [highlightedIds, setHighlightedIds] = useState<ReadonlySet<string>>(new Set());
  const [pendingActionId, setPendingActionId] = useState<string | null>(null);
  const [isCompletedOpen, setIsCompletedOpen] = useState<boolean>(false);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);

  const hasLoadedInitiallyRef = useRef<boolean>(false);
  const knownWaitingIdsRef = useRef<Set<string>>(new Set());
  const highlightTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  const isDoctor = hasRole(actor, "DOCTOR");
  const isPsychologist =
    hasRole(actor, "PSYCHOLOGIST") || actor.councilType === "CRP";
  const isPsychologistOnly = isPsychologist && !isDoctor;

  const getClinicalRecordHref = (encounterId: string): string =>
    isPsychologistOnly
      ? `/atendimento/${encounterId}/psicologia`
      : `/atendimento/${encounterId}`;

  const openRecordPrimaryLabel = isPsychologistOnly
    ? "Abrir Prontuário Psicológico (CRP)"
    : "Abrir Prontuário Clínico";

  const scheduleHighlightRemoval = useCallback((encounterId: string) => {
    const existingTimer = highlightTimersRef.current.get(encounterId);
    if (existingTimer !== undefined) {
      clearTimeout(existingTimer);
    }

    const timer = setTimeout(() => {
      highlightTimersRef.current.delete(encounterId);
      setHighlightedIds((prev) => {
        if (!prev.has(encounterId)) {
          return prev;
        }
        const next = new Set(prev);
        next.delete(encounterId);
        return next;
      });
    }, HIGHLIGHT_DURATION_MS);

    highlightTimersRef.current.set(encounterId, timer);
  }, []);

  const fetchQueue = useCallback(
    async (options?: { readonly silent?: boolean; readonly detectNewArrivals?: boolean }) => {
      const silent = options?.silent ?? false;
      const detectNewArrivals = options?.detectNewArrivals ?? false;

      if (!silent) {
        setIsRefreshing(true);
      }

      try {
        const response = await fetch("/api/v1/encounters?mineOnly=true", {
          method: "GET",
          headers: { Accept: "application/json" },
          cache: "no-store",
        });

        if (response.status === 401) {
          setAlert({
            kind: "error",
            message: "Sua sessão expirou. Faça login novamente para continuar atendendo.",
          });
          return;
        }

        const rawJson: unknown = await response.json();

        if (!response.ok) {
          const parsedErr = apiErrorResponseSchema.safeParse(rawJson);
          setAlert({
            kind: "error",
            message:
              parsedErr.success && parsedErr.data.detail !== undefined
                ? parsedErr.data.detail
                : "Não foi possível carregar sua fila de atendimento. Tente atualizar.",
          });
          return;
        }

        const parsed = encountersListResponseSchema.safeParse(rawJson);
        if (!parsed.success) {
          setAlert({
            kind: "error",
            message: "Resposta inesperada ao carregar a fila de atendimento.",
          });
          return;
        }

        const items = parsed.data.data;
        const currentWaitingIds = new Set(
          items.filter((item) => item.status === "WAITING").map((item) => item.id),
        );

        if (hasLoadedInitiallyRef.current && detectNewArrivals) {
          const newlyArrived = items.filter(
            (item) =>
              item.status === "WAITING" && !knownWaitingIdsRef.current.has(item.id),
          );

          const latestArrival = newlyArrived[0];
          if (latestArrival !== undefined) {
            setNewArrival({
              encounterId: latestArrival.id,
              patientDisplayName: latestArrival.patientDisplayName,
              queueNumber: latestArrival.queueNumber,
              roomName: latestArrival.roomName,
            });

            setHighlightedIds((prev) => {
              const next = new Set(prev);
              for (const item of newlyArrived) {
                next.add(item.id);
              }
              return next;
            });

            for (const item of newlyArrived) {
              scheduleHighlightRemoval(item.id);
            }
          }
        }

        knownWaitingIdsRef.current = currentWaitingIds;
        hasLoadedInitiallyRef.current = true;
        setEncounters(items);
        setLastSyncedAt(new Date().toISOString());
      } catch {
        setAlert({
          kind: "error",
          message: "Falha de comunicação com o servidor. Verifique sua conexão.",
        });
      } finally {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    },
    [scheduleHighlightRemoval],
  );

  // Initial load
  useEffect(() => {
    void fetchQueue({ silent: true, detectNewArrivals: false });
  }, [fetchQueue]);

  // Live clock tick for elapsed time counters
  useEffect(() => {
    const intervalId = setInterval(() => {
      setNowMs(Date.now());
    }, TICK_INTERVAL_MS);

    return () => {
      clearInterval(intervalId);
    };
  }, []);

  // Cleanup highlight timers on unmount
  useEffect(() => {
    const timersMap = highlightTimersRef.current;
    return () => {
      for (const timer of timersMap.values()) {
        clearTimeout(timer);
      }
      timersMap.clear();
    };
  }, []);

  // Real-time SSE subscription
  useEffect(() => {
    const eventSource = new EventSource("/api/v1/encounters/stream");

    const handleQueueEvent = (event: MessageEvent<string>) => {
      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(event.data);
      } catch {
        void fetchQueue({ silent: true, detectNewArrivals: true });
        return;
      }

      const parsed = sseEventPayloadSchema.safeParse(parsedJson);
      if (!parsed.success) {
        void fetchQueue({ silent: true, detectNewArrivals: true });
        return;
      }

      const isArrivalEvent =
        parsed.data.type === "ENCOUNTER_CREATED" ||
        (parsed.data.type === "ENCOUNTER_REASSIGNED" &&
          parsed.data.professionalId === actor.professionalId);

      void fetchQueue({
        silent: true,
        detectNewArrivals: isArrivalEvent,
      });
    };

    eventSource.onopen = () => {
      setConnectionState("connected");
    };

    eventSource.onerror = () => {
      setConnectionState("reconnecting");
    };

    eventSource.addEventListener("ENCOUNTER_CREATED", handleQueueEvent);
    eventSource.addEventListener("ENCOUNTER_UPDATED", handleQueueEvent);
    eventSource.addEventListener("ENCOUNTER_REASSIGNED", handleQueueEvent);

    return () => {
      eventSource.removeEventListener("ENCOUNTER_CREATED", handleQueueEvent);
      eventSource.removeEventListener("ENCOUNTER_UPDATED", handleQueueEvent);
      eventSource.removeEventListener("ENCOUNTER_REASSIGNED", handleQueueEvent);
      eventSource.close();
    };
  }, [actor.professionalId, fetchQueue]);

  const handleTransition = useCallback(
    async (
      encounter: EncounterQueueItemDto,
      targetStatus: EncounterStatus,
    ): Promise<void> => {
      setPendingActionId(encounter.id);
      setAlert(null);

      try {
        const response = await fetch(`/api/v1/encounters/${encounter.id}/transition`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify({
            targetStatus,
            version: encounter.version,
          }),
        });

        const rawJson: unknown = await response.json();

        if (response.status === 409) {
          const parsedErr = apiErrorResponseSchema.safeParse(rawJson);
          setAlert({
            kind: "conflict",
            message:
              parsedErr.success && parsedErr.data.detail !== undefined
                ? `${parsedErr.data.detail} A fila foi atualizada automaticamente.`
                : "Este atendimento foi alterado por outro usuário. A fila foi atualizada automaticamente.",
          });
          await fetchQueue({ silent: true, detectNewArrivals: false });
          return;
        }

        if (response.status === 401) {
          setAlert({
            kind: "error",
            message: "Sua sessão expirou. Faça login novamente.",
          });
          return;
        }

        if (!response.ok) {
          const parsedErr = apiErrorResponseSchema.safeParse(rawJson);
          setAlert({
            kind: "error",
            message:
              parsedErr.success && parsedErr.data.detail !== undefined
                ? parsedErr.data.detail
                : "Não foi possível atualizar o status do atendimento.",
          });
          await fetchQueue({ silent: true, detectNewArrivals: false });
          return;
        }

        const parsed = singleEncounterResponseSchema.safeParse(rawJson);
        if (parsed.success) {
          const updatedItem = parsed.data.data;
          setEncounters((prev) =>
            prev.map((item) => (item.id === updatedItem.id ? updatedItem : item)),
          );
          if (newArrival?.encounterId === updatedItem.id) {
            setNewArrival(null);
          }
          setLastSyncedAt(new Date().toISOString());
        } else {
          await fetchQueue({ silent: true, detectNewArrivals: false });
        }
      } catch {
        setAlert({
          kind: "error",
          message: "Erro de rede ao atualizar atendimento. Tente novamente.",
        });
      } finally {
        setPendingActionId(null);
      }
    },
    [fetchQueue, newArrival?.encounterId],
  );

  const waitingEncounters = useMemo(
    () => encounters.filter((item) => item.status === "WAITING"),
    [encounters],
  );

  const calledEncounters = useMemo(
    () => encounters.filter((item) => item.status === "CALLED"),
    [encounters],
  );

  const inProgressEncounters = useMemo(
    () => encounters.filter((item) => item.status === "IN_PROGRESS"),
    [encounters],
  );

  const activeEncounters = useMemo(
    () => [...inProgressEncounters, ...calledEncounters],
    [inProgressEncounters, calledEncounters],
  );

  const completedEncounters = useMemo(
    () =>
      encounters
        .filter(
          (item): item is EncounterQueueItemDto & {
            readonly status: "FINISHED" | "NO_SHOW" | "CANCELLED";
          } =>
            item.status === "FINISHED" ||
            item.status === "NO_SHOW" ||
            item.status === "CANCELLED",
        )
        .sort((a, b) => {
          const timeA = new Date(a.finishedAt ?? a.updatedAt).getTime();
          const timeB = new Date(b.finishedAt ?? b.updatedAt).getTime();
          return timeB - timeA;
        }),
    [encounters],
  );

  const finishedCount = useMemo(
    () => encounters.filter((item) => item.status === "FINISHED").length,
    [encounters],
  );

  // Keyboard shortcut Alt+C: Call next priority patient in waiting queue
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
        return;
      }
      if (event.key.toLowerCase() !== "c") {
        return;
      }
      const target = event.target;
      if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement
      ) {
        return;
      }
      const nextWaiting = waitingEncounters[0];
      if (nextWaiting !== undefined && pendingActionId === null) {
        event.preventDefault();
        void handleTransition(nextWaiting, "CALLED");
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [waitingEncounters, pendingActionId, handleTransition]);

  const activeRoomLabel = useMemo(() => {
    const firstActive = activeEncounters[0] ?? waitingEncounters[0];
    return firstActive !== undefined ? firstActive.roomName : null;
  }, [activeEncounters, waitingEncounters]);

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">
      {/* Top Workspace Header */}
      <header className="flex flex-col gap-4 rounded-2xl border border-[#C3E7EC] bg-white p-5 shadow-xs sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-2xl font-semibold tracking-tight text-[#263547]">
              Minha Fila Hoje
            </h1>
            {isPsychologist && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-800 ring-1 ring-inset ring-indigo-200">
                <svg
                  className="h-3.5 w-3.5"
                  viewBox="0 0 20 20"
                  fill="currentColor"
                  aria-hidden="true"
                >
                  <path
                    fillRule="evenodd"
                    d="M10 1a4.5 4.5 0 0 0-4.5 4.5V9H5a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6a2 2 0 0 0-2-2h-.5V5.5A4.5 4.5 0 0 0 10 1Zm3 8V5.5a3 3 0 1 0-6 0V9h6Z"
                    clipRule="evenodd"
                  />
                </svg>
                Sigilo Psicológico (CRP)
              </span>
            )}
          </div>
          <p className="text-sm text-slate-500 capitalize">
            {formatBahiaTodayLabel(nowMs)}
            {activeRoomLabel !== null ? (
              <span className="normal-case text-slate-600">
                {" "}
                • Atendendo em{" "}
                <strong className="font-medium text-slate-800">{activeRoomLabel}</strong>
              </span>
            ) : null}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {/* Live SSE indicator */}
          <div
            className={`inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-xs font-medium ring-1 ring-inset ${
              connectionState === "connected"
                ? "bg-emerald-50 text-emerald-800 ring-emerald-200"
                : connectionState === "reconnecting"
                  ? "bg-amber-50 text-amber-800 ring-amber-200"
                  : "bg-slate-100 text-slate-600 ring-slate-200"
            }`}
            role="status"
            aria-live="polite"
          >
            <span className="relative flex h-2 w-2" aria-hidden="true">
              {connectionState === "connected" ? (
                <>
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-600" />
                </>
              ) : connectionState === "reconnecting" ? (
                <span className="relative inline-flex h-2 w-2 rounded-full bg-amber-500" />
              ) : (
                <span className="relative inline-flex h-2 w-2 rounded-full bg-slate-400" />
              )}
            </span>
            {connectionState === "connected"
              ? "Tempo real ativo"
              : connectionState === "reconnecting"
                ? "Reconectando..."
                : "Conectando..."}
          </div>

          <button
            type="button"
            onClick={() => void fetchQueue({ silent: false, detectNewArrivals: false })}
            disabled={isRefreshing}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#C3E7EC] bg-white px-3 py-1.5 text-xs font-semibold text-[#263547] transition hover:bg-[#E6F6F8] focus:outline-none focus:ring-2 focus:ring-[#1E7A84] focus:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <svg
              className={`h-3.5 w-3.5 text-slate-500 ${isRefreshing ? "animate-spin" : ""}`}
              viewBox="0 0 20 20"
              fill="currentColor"
              aria-hidden="true"
            >
              <path
                fillRule="evenodd"
                d="M15.312 11.424a5.5 5.5 0 0 1-9.201 2.466l-.312-.311h2.433a.75.75 0 0 0 0-1.5H3.989a.75.75 0 0 0-.75.75v4.242a.75.75 0 0 0 1.5 0v-2.43l.31.31a7 7 0 0 0 11.712-3.138.75.75 0 0 0-1.449-.39Zm1.23-3.723a.75.75 0 0 0 .219-.53V2.929a.75.75 0 0 0-1.5 0V5.36l-.31-.31A7 7 0 0 0 3.239 8.188a.75.75 0 1 0 1.448.389A5.5 5.5 0 0 1 13.89 6.11l.311.31h-2.432a.75.75 0 0 0 0 1.5h4.243a.75.75 0 0 0 .53-.219Z"
                clipRule="evenodd"
              />
            </svg>
            Atualizar
          </button>

          {lastSyncedAt !== null && (
            <span className="hidden text-xs text-slate-400 sm:inline">
              Atualizado às {formatBahiaTime(lastSyncedAt)}
            </span>
          )}
        </div>
      </header>

      {/* Missing professional profile notice */}
      {actor.professionalId === null && (
        <div
          role="alert"
          className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900"
        >
          Seu usuário ainda não está vinculado a um cadastro de profissional ativo.
          Solicite à administração a associação do seu registro profissional para receber
          pacientes na fila.
        </div>
      )}

      {/* Conflict / Error Alert Banner */}
      {alert !== null && (
        <div
          role="alert"
          className={`flex items-start justify-between gap-4 rounded-xl border px-4 py-3 text-sm ${
            alert.kind === "conflict"
              ? "border-amber-200 bg-amber-50 text-amber-900"
              : alert.kind === "error"
                ? "border-rose-200 bg-rose-50 text-rose-900"
                : "border-[#C3E7EC] bg-[#E6F6F8] text-[#263547]"
          }`}
        >
          <div className="flex items-start gap-2.5">
            <svg
              className="mt-0.5 h-4 w-4 shrink-0"
              viewBox="0 0 20 20"
              fill="currentColor"
              aria-hidden="true"
            >
              <path
                fillRule="evenodd"
                d="M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0Zm-8-5a.75.75 0 0 1 .75.75v4.5a.75.75 0 0 1-1.5 0v-4.5A.75.75 0 0 1 10 5Zm0 10a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z"
                clipRule="evenodd"
              />
            </svg>
            <p className="font-medium">{alert.message}</p>
          </div>
          <button
            type="button"
            onClick={() => setAlert(null)}
            className="shrink-0 rounded-md px-2 py-0.5 text-xs font-medium opacity-75 transition hover:opacity-100"
            aria-label="Fechar aviso"
          >
            Fechar
          </button>
        </div>
      )}

      {/* Subtle New Arrival Banner */}
      {newArrival !== null && (
        <div
          role="status"
          aria-live="polite"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#C3E7EC] bg-[#E6F6F8] px-4 py-3 text-sm text-[#263547] shadow-xs"
        >
          <div className="flex items-center gap-2.5">
            <span className="flex h-2.5 w-2.5 rounded-full bg-[#1E7A84]" aria-hidden="true" />
            <p>
              <span className="font-semibold">Novo paciente na fila:</span>{" "}
              <span className="font-medium">{newArrival.patientDisplayName}</span>{" "}
              <span className="text-[#1E7A84]">
                (Senha {newArrival.queueNumber} • {newArrival.roomName})
              </span>
            </p>
          </div>
          <button
            type="button"
            onClick={() => setNewArrival(null)}
            className="rounded-md px-2 py-1 text-xs font-semibold text-[#263547] transition hover:bg-[#C3E7EC]/60"
          >
            Dispensar
          </button>
        </div>
      )}

      {/* Summary Metric Cards */}
      <section aria-label="Resumo da fila de hoje" className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-[#C3E7EC]/80 bg-white p-4 shadow-xs">
          <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
            Aguardando
          </p>
          <p className="mt-1.5 text-3xl font-semibold tabular-nums text-[#263547]">
            {waitingEncounters.length}
          </p>
          <p className="mt-1 text-xs text-slate-500">na sala de espera</p>
        </div>

        <div className="rounded-xl border border-amber-200/80 bg-white p-4 shadow-xs">
          <p className="text-xs font-medium uppercase tracking-wide text-amber-700">
            Chamado
          </p>
          <p className="mt-1.5 text-3xl font-semibold tabular-nums text-amber-700">
            {calledEncounters.length}
          </p>
          <p className="mt-1 text-xs text-slate-500">aguardando entrada</p>
        </div>

        <div className="rounded-xl border border-[#C3E7EC] bg-[#E6F6F8]/45 p-4 shadow-xs">
          <p className="text-xs font-medium uppercase tracking-wide text-[#1E7A84]">
            Em Atendimento
          </p>
          <p className="mt-1.5 text-3xl font-semibold tabular-nums text-[#263547]">
            {inProgressEncounters.length}
          </p>
          <p className="mt-1 text-xs text-[#1E7A84]">consulta ativa</p>
        </div>

        <div className="rounded-xl border border-[#C3E7EC]/80 bg-white p-4 shadow-xs">
          <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
            Finalizados hoje
          </p>
          <p className="mt-1.5 text-3xl font-semibold tabular-nums text-emerald-700">
            {finishedCount}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {completedEncounters.length > finishedCount
              ? `${completedEncounters.length} encerrados no total`
              : "atendimentos concluídos"}
          </p>
        </div>
      </section>

      {/* Loading Skeleton */}
      {isLoading ? (
        <div className="space-y-4">
          <div className="h-44 animate-pulse rounded-2xl border border-slate-200 bg-white" />
          <div className="h-32 animate-pulse rounded-2xl border border-slate-200 bg-white" />
        </div>
      ) : (
        <>
          {/* Section 1: Atendimento Atual (IN_PROGRESS / CALLED) */}
          <section aria-labelledby="current-encounter-heading" className="space-y-3">
            <div className="flex items-center justify-between">
              <h2
                id="current-encounter-heading"
                className="text-base font-semibold text-slate-900"
              >
                Atendimento Atual
              </h2>
              {activeEncounters.length > 0 && (
                <span className="text-xs font-medium text-slate-500">
                  {activeEncounters.length}{" "}
                  {activeEncounters.length === 1 ? "paciente ativo" : "pacientes ativos"}
                </span>
              )}
            </div>

            {activeEncounters.length === 0 ? (
              <div className="flex flex-col items-center justify-between gap-4 rounded-2xl border border-dashed border-slate-300 bg-slate-50/70 p-6 text-center sm:flex-row sm:text-left">
                <div className="space-y-1">
                  <p className="text-sm font-medium text-slate-700">
                    Nenhum paciente chamado ou em atendimento no momento.
                  </p>
                  <p className="text-xs text-slate-500">
                    {waitingEncounters.length > 0
                      ? "Clique em \"Chamar Paciente\" na fila abaixo (ou pressione Alt + C) para iniciar."
                      : "Assim que a recepção encaminhar um paciente, ele aparecerá aqui em tempo real."}
                  </p>
                </div>

                {waitingEncounters[0] !== undefined && (
                  <button
                    type="button"
                    disabled={pendingActionId !== null}
                    onClick={() => {
                      const nextPatient = waitingEncounters[0];
                      if (nextPatient !== undefined) {
                        void handleTransition(nextPatient, "CALLED");
                      }
                    }}
                    className="inline-flex shrink-0 items-center gap-2 rounded-xl bg-[#263547] px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-[#1B2735] focus:outline-none focus:ring-2 focus:ring-[#1E7A84] focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    Chamar Próximo ({waitingEncounters[0].queueNumber})
                  </button>
                )}
              </div>
            ) : (
              <div className="space-y-4">
                {activeEncounters.map((encounter) => {
                  const isInProgress = encounter.status === "IN_PROGRESS";
                  const isBusy = pendingActionId === encounter.id;
                  const recordHref = getClinicalRecordHref(encounter.id);
                  const referenceTime = isInProgress
                    ? (encounter.startedAt ?? encounter.calledAt ?? encounter.checkedInAt)
                    : (encounter.calledAt ?? encounter.checkedInAt);
                  const elapsedMinutes = computeElapsedMinutes(referenceTime, nowMs);

                  return (
                    <article
                      key={encounter.id}
                      className={`rounded-2xl border bg-white p-6 shadow-sm transition ${
                        isInProgress
                          ? "border-[#9ED8DF] ring-1 ring-[#E6F6F8]"
                          : "border-amber-300 ring-1 ring-amber-100"
                      }`}
                    >
                      <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
                        <div className="space-y-3">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ${
                                isInProgress
                                  ? "bg-[#263547] text-white"
                                  : "bg-amber-100 text-amber-900 ring-1 ring-inset ring-amber-300"
                              }`}
                            >
                              <span
                                className={`h-1.5 w-1.5 rounded-full ${
                                  isInProgress ? "bg-[#9ED8DF]" : "bg-amber-600"
                                }`}
                                aria-hidden="true"
                              />
                              {isInProgress ? "Em Atendimento" : "Paciente Chamado"}
                            </span>

                            <span className="rounded-md bg-[#E6F6F8] px-2.5 py-1 font-mono text-xs font-semibold text-[#263547]">
                              Senha {encounter.queueNumber}
                            </span>

                            <PriorityBadge priority={encounter.priorityLevel} />
                          </div>

                          <div>
                            <h3 className="text-xl font-semibold text-[#263547]">
                              {encounter.patientDisplayName}
                            </h3>
                            <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-slate-600">
                              <span>
                                <span className="text-slate-400">Especialidade:</span>{" "}
                                <strong className="font-medium text-slate-800">
                                  {encounter.specialtyName}
                                </strong>
                              </span>
                              <span>
                                <span className="text-slate-400">Consultório:</span>{" "}
                                <strong className="font-medium text-[#1E7A84]">
                                  {encounter.roomName}
                                </strong>
                              </span>
                              <span>
                                <span className="text-slate-400">Check-in:</span>{" "}
                                {formatBahiaTime(encounter.checkedInAt)}
                              </span>
                            </div>
                          </div>

                          <div className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600">
                            <svg
                              className="h-4 w-4 text-slate-400"
                              viewBox="0 0 20 20"
                              fill="currentColor"
                              aria-hidden="true"
                            >
                              <path
                                fillRule="evenodd"
                                d="M10 18a8 8 0 1 0 0-16 8 8 0 0 0 0 16Zm.75-13a.75.75 0 0 0-1.5 0v5c0 .414.336.75.75.75h4a.75.75 0 0 0 0-1.5h-3.25V5Z"
                                clipRule="evenodd"
                              />
                            </svg>
                            {isInProgress
                              ? `Em atendimento ${formatWaitDuration(elapsedMinutes)}`
                              : `Chamado ${formatWaitDuration(elapsedMinutes)}`}
                          </div>
                        </div>

                        {/* Action Buttons */}
                        <div className="flex flex-wrap items-center gap-2.5 lg:justify-end">
                          {encounter.status === "CALLED" ? (
                            <>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() =>
                                  void handleTransition(encounter, "IN_PROGRESS")
                                }
                                className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#263547] px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-[#1B2735] focus:outline-none focus:ring-2 focus:ring-[#1E7A84] focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
                              >
                                {isBusy ? "Atualizando..." : "Iniciar Atendimento"}
                              </button>
                              <Link
                                href={recordHref}
                                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#C3E7EC] bg-[#E6F6F8] px-3.5 py-2.5 text-sm font-semibold text-[#1E7A84] transition hover:bg-[#D5EFF3] hover:text-[#263547] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84] focus-visible:ring-offset-2"
                              >
                                Ver Prontuário
                              </Link>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleTransition(encounter, "WAITING")}
                                className="inline-flex items-center justify-center rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-medium text-slate-700 transition hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-slate-400 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
                              >
                                Voltar para Espera
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleTransition(encounter, "NO_SHOW")}
                                className="inline-flex items-center justify-center rounded-xl border border-rose-200 bg-rose-50/70 px-3.5 py-2.5 text-sm font-medium text-rose-700 transition hover:bg-rose-100 focus:outline-none focus:ring-2 focus:ring-rose-400 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
                              >
                                Não Compareceu
                              </button>
                            </>
                          ) : (
                            <>
                              <Link
                                href={recordHref}
                                className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#263547] px-5 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-[#1B2735] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84] focus-visible:ring-offset-2"
                              >
                                {isPsychologistOnly ? (
                                  <svg
                                    className="h-4 w-4 text-[#9ED8DF]"
                                    viewBox="0 0 20 20"
                                    fill="currentColor"
                                    aria-hidden="true"
                                  >
                                    <path
                                      fillRule="evenodd"
                                      d="M10 1a4.5 4.5 0 0 0-4.5 4.5V9H5a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6a2 2 0 0 0-2-2h-.5V5.5A4.5 4.5 0 0 0 10 1Zm3 8V5.5a3 3 0 1 0-6 0V9h6Z"
                                      clipRule="evenodd"
                                    />
                                  </svg>
                                ) : (
                                  <svg
                                    className="h-4 w-4 text-[#9ED8DF]"
                                    viewBox="0 0 20 20"
                                    fill="currentColor"
                                    aria-hidden="true"
                                  >
                                    <path
                                      fillRule="evenodd"
                                      d="M4.5 2A1.5 1.5 0 0 0 3 3.5v13A1.5 1.5 0 0 0 4.5 18h11a1.5 1.5 0 0 0 1.5-1.5V7.621a1.5 1.5 0 0 0-.44-1.06l-4.12-4.122A1.5 1.5 0 0 0 11.378 2H4.5Zm2.25 8.5a.75.75 0 0 0 0 1.5h6.5a.75.75 0 0 0 0-1.5h-6.5Zm0 3a.75.75 0 0 0 0 1.5h6.5a.75.75 0 0 0 0-1.5h-6.5Z"
                                      clipRule="evenodd"
                                    />
                                  </svg>
                                )}
                                <span>{openRecordPrimaryLabel}</span>
                              </Link>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleTransition(encounter, "FINISHED")}
                                className="inline-flex items-center justify-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-2.5 text-sm font-semibold text-emerald-900 shadow-xs transition hover:bg-emerald-100 focus:outline-none focus:ring-2 focus:ring-emerald-600 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
                              >
                                {isBusy ? "Finalizando..." : "Finalizar Atendimento"}
                              </button>
                            </>
                          )}
                        </div>
                      </div>

                      {isInProgress && isPsychologist && (
                        <div className="mt-4 border-t border-slate-100 pt-3.5">
                          <div className="flex items-center gap-2.5 rounded-xl border border-indigo-200 bg-indigo-50/70 px-3.5 py-2.5 text-xs font-medium text-indigo-900">
                            <svg
                              className="h-4 w-4 shrink-0 text-indigo-600"
                              viewBox="0 0 20 20"
                              fill="currentColor"
                              aria-hidden="true"
                            >
                              <path
                                fillRule="evenodd"
                                d="M10 1a4.5 4.5 0 0 0-4.5 4.5V9H5a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6a2 2 0 0 0-2-2h-.5V5.5A4.5 4.5 0 0 0 10 1Zm3 8V5.5a3 3 0 1 0-6 0V9h6Z"
                                clipRule="evenodd"
                              />
                            </svg>
                            <span>
                              Ambiente de Prontuário Psicológico sigiloso — acesso restrito conforme Resolução CFP/CRP
                            </span>
                          </div>
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </section>

          {/* Section 2: Próximos na Fila (WAITING) */}
          <section aria-labelledby="waiting-queue-heading" className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h2
                  id="waiting-queue-heading"
                  className="text-base font-semibold text-slate-900"
                >
                  Próximos na Fila
                </h2>
                <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700">
                  {waitingEncounters.length}
                </span>
              </div>
              <p className="text-xs text-slate-500">
                Ordenado por prioridade legal e horário de chegada • Atalho:{" "}
                <kbd className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[11px] text-slate-600">
                  Alt + C
                </kbd>
              </p>
            </div>

            {waitingEncounters.length === 0 ? (
              <div className="rounded-2xl border border-slate-200/80 bg-white p-8 text-center shadow-xs">
                <p className="text-sm font-medium text-slate-700">
                  Nenhum paciente aguardando no momento.
                </p>
                <p className="mt-1 text-sm text-slate-500">
                  Você será notificado assim que a recepção encaminhar o próximo.
                </p>
              </div>
            ) : (
              <ul className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-[#C3E7EC] bg-white shadow-xs">
                {waitingEncounters.map((encounter, index) => {
                  const waitMinutes = computeElapsedMinutes(encounter.checkedInAt, nowMs);
                  const isHighlighted = highlightedIds.has(encounter.id);
                  const isBusy = pendingActionId === encounter.id;

                  return (
                    <li
                      key={encounter.id}
                      className={`flex flex-col gap-4 p-4 transition-colors sm:flex-row sm:items-center sm:justify-between sm:px-5 ${
                        isHighlighted ? "bg-[#E6F6F8]/80" : "hover:bg-[#E6F6F8]/35"
                      }`}
                    >
                      <div className="flex items-start gap-3.5">
                        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#E6F6F8] font-mono text-xs font-semibold text-[#263547]">
                          {encounter.queueNumber}
                        </div>

                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-base font-semibold text-[#263547]">
                              {encounter.patientDisplayName}
                            </span>
                            <PriorityBadge priority={encounter.priorityLevel} />
                            {index === 0 && (
                              <span className="rounded-full bg-[#E6F6F8] px-2 py-0.5 text-[11px] font-semibold text-[#1E7A84] ring-1 ring-inset ring-[#C3E7EC]">
                                Próximo
                              </span>
                            )}
                            {isHighlighted && (
                              <span className="rounded-full bg-[#1E7A84] px-2 py-0.5 text-[11px] font-semibold text-white">
                                Novo
                              </span>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
                            <span>{encounter.specialtyName}</span>
                            <span aria-hidden="true">•</span>
                            <span>{encounter.roomName}</span>
                            <span aria-hidden="true">•</span>
                            <span>Check-in às {formatBahiaTime(encounter.checkedInAt)}</span>
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-3 sm:justify-end">
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium ${getWaitBadgeClass(waitMinutes)}`}
                        >
                          <svg
                            className="h-3.5 w-3.5"
                            viewBox="0 0 20 20"
                            fill="currentColor"
                            aria-hidden="true"
                          >
                            <path
                              fillRule="evenodd"
                              d="M10 18a8 8 0 1 0 0-16 8 8 0 0 0 0 16Zm.75-13a.75.75 0 0 0-1.5 0v5c0 .414.336.75.75.75h4a.75.75 0 0 0 0-1.5h-3.25V5Z"
                              clipRule="evenodd"
                            />
                          </svg>
                          {formatWaitDuration(waitMinutes)}
                        </span>

                        <button
                          type="button"
                          disabled={pendingActionId !== null}
                          onClick={() => void handleTransition(encounter, "CALLED")}
                          className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#263547] px-4 py-2 text-sm font-semibold text-white shadow-xs transition hover:bg-[#1B2735] focus:outline-none focus:ring-2 focus:ring-[#1E7A84] focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
                        >
                          {isBusy ? "Chamando..." : "Chamar Paciente"}
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {/* Section 3: Finalizados Hoje (FINISHED / NO_SHOW / CANCELLED) — Collapsible */}
          <section aria-labelledby="completed-today-heading">
            <div className="overflow-hidden rounded-2xl border border-[#C3E7EC] bg-white shadow-xs">
              <button
                type="button"
                id="completed-today-heading"
                aria-expanded={isCompletedOpen}
                aria-controls="completed-today-panel"
                onClick={() => setIsCompletedOpen((prev) => !prev)}
                className="flex w-full items-center justify-between px-5 py-4 text-left transition hover:bg-[#E6F6F8]/50 focus:outline-none focus:ring-2 focus:ring-inset focus:ring-[#1E7A84]"
              >
                <div className="flex items-center gap-2.5">
                  <span className="text-base font-semibold text-[#263547]">
                    Finalizados Hoje
                  </span>
                  <span className="rounded-full bg-[#E6F6F8] px-2.5 py-0.5 text-xs font-semibold text-[#263547]">
                    {completedEncounters.length}
                  </span>
                </div>
                <svg
                  className={`h-5 w-5 text-slate-400 transition-transform ${
                    isCompletedOpen ? "rotate-180" : ""
                  }`}
                  viewBox="0 0 20 20"
                  fill="currentColor"
                  aria-hidden="true"
                >
                  <path
                    fillRule="evenodd"
                    d="M5.22 8.22a.75.75 0 0 1 1.06 0L10 11.94l3.72-3.72a.75.75 0 1 1 1.06 1.06l-4.25 4.25a.75.75 0 0 1-1.06 0L5.22 9.28a.75.75 0 0 1 0-1.06Z"
                    clipRule="evenodd"
                  />
                </svg>
              </button>

              {isCompletedOpen && (
                <div id="completed-today-panel" className="border-t border-slate-100">
                  {completedEncounters.length === 0 ? (
                    <p className="px-5 py-6 text-center text-sm text-slate-500">
                      Nenhum atendimento finalizado ou encerrado até o momento hoje.
                    </p>
                  ) : (
                    <ul className="divide-y divide-slate-100">
                      {completedEncounters.map((encounter) => {
                        const statusMeta = COMPLETED_STATUS_META[encounter.status];
                        const closedAt = encounter.finishedAt ?? encounter.updatedAt;

                        return (
                          <li
                            key={encounter.id}
                            className="flex flex-col gap-2 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between"
                          >
                            <div className="flex items-center gap-3">
                              <span className="rounded-md bg-slate-100 px-2 py-1 font-mono text-xs font-medium text-slate-600">
                                {encounter.queueNumber}
                              </span>
                              <div>
                                <p className="text-sm font-medium text-slate-800">
                                  {encounter.patientDisplayName}
                                </p>
                                <p className="text-xs text-slate-500">
                                  {encounter.specialtyName} • {encounter.roomName}
                                </p>
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-3">
                              {encounter.status === "FINISHED" && (
                                <Link
                                  href={getClinicalRecordHref(encounter.id)}
                                  className="inline-flex items-center gap-1 rounded-lg border border-[#C3E7EC] bg-[#E6F6F8] px-2.5 py-1 text-xs font-semibold text-[#1E7A84] transition hover:bg-[#D5EFF3] hover:text-[#263547] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84]"
                                >
                                  Ver Prontuário
                                </Link>
                              )}
                              <span
                                className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${statusMeta.badgeClass}`}
                              >
                                {statusMeta.label}
                              </span>
                              <span className="text-xs tabular-nums text-slate-500">
                                {formatBahiaTime(closedAt)}
                              </span>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              )}
            </div>
          </section>
        </>
      )}
    </div>
  );
}
