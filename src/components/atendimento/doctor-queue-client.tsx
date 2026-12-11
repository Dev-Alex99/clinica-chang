"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { hasRole } from "@/lib/auth/roles";
import type { AuthActor } from "@/lib/auth/roles";
import { apiFetch } from "@/lib/client/api-fetch";
import { useQueueStream } from "@/lib/client/use-queue-stream";
import { ConnectionNotice } from "@/components/shared/connection-notice";
import { useFocusCalledEncounter, useFocusNextStep } from "./called-encounter-focus";
import { QueueAlertBanner } from "./queue-alert-banner";
import type { QueueAlert } from "./queue-alert-banner";
import { useLatestRequest } from "@/lib/client/use-latest-request";
import { useShortcuts } from "@/lib/client/shortcuts/use-shortcuts";
import {
  encountersListResponseSchema,
  singleEncounterResponseSchema,
  apiErrorResponseSchema,
  sseEventPayloadSchema,
} from "./doctor-queue-schemas";
import type { EncounterStatus, EncounterQueueItemDto } from "./doctor-queue-schemas";
import { ActiveEncounterCard } from "./queue/active-encounter-card";
import { CompletedTodaySection } from "./queue/completed-today-section";
import { formatBahiaTime, formatBahiaTodayLabel, LockIcon } from "./queue/queue-presentation";
import { NewArrivalBanner, QueueSummaryPills, RefreshIcon } from "./queue/queue-summary";
import { WaitingQueueList } from "./queue/waiting-queue-list";
const TICK_INTERVAL_MS = 30_000;
const HIGHLIGHT_DURATION_MS = 8_000;

interface NewArrivalNotice {
  readonly encounterId: string;
  readonly patientDisplayName: string;
  readonly queueNumber: string;
  readonly roomName: string;
}

export interface DoctorQueueClientProps {
  readonly actor: AuthActor;
  /** Called after each queue refresh, so the home page can refresh what depends on it (agenda). */
  readonly onQueueChanged?: () => void;
}

export function DoctorQueueClient({ actor, onQueueChanged }: DoctorQueueClientProps) {
  const [encounters, setEncounters] = useState<readonly EncounterQueueItemDto[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [alert, setAlert] = useState<QueueAlert | null>(null);
  const [newArrival, setNewArrival] = useState<NewArrivalNotice | null>(null);
  const [highlightedIds, setHighlightedIds] = useState<ReadonlySet<string>>(new Set());
  const [pendingActionId, setPendingActionId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);

  const hasLoadedInitiallyRef = useRef<boolean>(false);
  const knownWaitingIdsRef = useRef<Set<string>>(new Set());
  const highlightTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const onQueueChangedRef = useRef(onQueueChanged);
  onQueueChangedRef.current = onQueueChanged;

  const isDoctor = hasRole(actor, "DOCTOR");
  const isPsychologist = hasRole(actor, "PSYCHOLOGIST") || actor.councilType === "CRP";
  const isPsychologistOnly = isPsychologist && !isDoctor;

  const getClinicalRecordHref = useCallback(
    (encounterId: string): string =>
      isPsychologistOnly ? `/atendimento/${encounterId}/psicologia` : `/atendimento/${encounterId}`,
    [isPsychologistOnly],
  );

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

  const beginQueueRequest = useLatestRequest();
  const hasFetchAlertRef = useRef<boolean>(false);

  const fetchQueue = useCallback(
    async (options?: { readonly silent?: boolean; readonly detectNewArrivals?: boolean }) => {
      const silent = options?.silent ?? false;
      const detectNewArrivals = options?.detectNewArrivals ?? false;
      const isLatest = beginQueueRequest();
      const showFetchError = (message: string): void => {
        hasFetchAlertRef.current = true;
        setAlert({ kind: "error", message });
      };

      if (!silent) {
        setIsRefreshing(true);
      }

      try {
        const response = await apiFetch("/api/v1/encounters?mineOnly=true", {
          method: "GET",
          headers: { Accept: "application/json" },
          cache: "no-store",
        });

        // The shared re-login dialog handles expired sessions.
        if (response.status === 401) {
          return;
        }

        const rawJson: unknown = await response.json();
        if (!isLatest()) {
          return;
        }

        if (!response.ok) {
          const parsedErr = apiErrorResponseSchema.safeParse(rawJson);
          showFetchError(
            parsedErr.success && parsedErr.data.detail !== undefined
              ? parsedErr.data.detail
              : "Não foi possível carregar sua fila de atendimento. Tente atualizar.",
          );
          return;
        }

        const parsed = encountersListResponseSchema.safeParse(rawJson);
        if (!parsed.success) {
          showFetchError("Resposta inesperada ao carregar a fila de atendimento.");
          return;
        }

        const items = parsed.data.data;
        const currentWaitingIds = new Set(
          items.filter((item) => item.status === "WAITING").map((item) => item.id),
        );

        if (hasLoadedInitiallyRef.current && detectNewArrivals) {
          const newlyArrived = items.filter(
            (item) => item.status === "WAITING" && !knownWaitingIdsRef.current.has(item.id),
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
        onQueueChangedRef.current?.();
        if (hasFetchAlertRef.current) {
          hasFetchAlertRef.current = false;
          setAlert(null);
        }
        setLastSyncedAt(new Date().toISOString());
      } catch {
        if (isLatest()) {
          showFetchError("Falha de comunicação com o servidor. Verifique sua conexão.");
        }
      } finally {
        if (isLatest()) {
          setIsLoading(false);
          setIsRefreshing(false);
        }
      }
    },
    [beginQueueRequest, scheduleHighlightRemoval],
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

  // Real-time updates with polling fallback
  const { isUnstable: isStreamUnstable } = useQueueStream((eventData) => {
    let isArrivalEvent = true;
    if (eventData !== null) {
      try {
        const parsed = sseEventPayloadSchema.safeParse(JSON.parse(eventData));
        if (parsed.success) {
          isArrivalEvent =
            parsed.data.type === "ENCOUNTER_CREATED" ||
            (parsed.data.type === "ENCOUNTER_REASSIGNED" &&
              parsed.data.professionalId === actor.professionalId);
        }
      } catch {
        // Unreadable payload: refresh and report any new arrival.
      }
    }
    void fetchQueue({ silent: true, detectNewArrivals: isArrivalEvent });
  });

  const focusNextStep = useFocusNextStep(encounters, pendingActionId !== null);
  const handleTransition = useCallback(
    async (encounter: EncounterQueueItemDto, targetStatus: EncounterStatus): Promise<void> => {
      setPendingActionId(encounter.id);
      setAlert(null);

      try {
        const response = await apiFetch(`/api/v1/encounters/${encounter.id}/transition`, {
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

        const parsedErr = apiErrorResponseSchema.safeParse(rawJson);
        if (parsedErr.success && parsedErr.data.code === "ENCOUNTER_RECORD_NOT_SIGNED") {
          setAlert({
            kind: "conflict",
            message:
              parsedErr.data.detail ?? "Assine o prontuário antes de finalizar o atendimento.",
            action: { href: getClinicalRecordHref(encounter.id), label: "Abrir prontuário" },
          });
          return;
        }

        if (response.status === 409) {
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
          focusNextStep(updatedItem.id, updatedItem.status);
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
    [fetchQueue, focusNextStep, getClinicalRecordHref, newArrival?.encounterId],
  );

  const waitingEncounters = useMemo(
    () => encounters.filter((item) => item.status === "WAITING"),
    [encounters],
  );
  const canCallNext = waitingEncounters.length > 0 && pendingActionId === null;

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
          (
            item,
          ): item is EncounterQueueItemDto & {
            readonly status: "FINISHED" | "NO_SHOW" | "CANCELLED";
          } =>
            item.status === "FINISHED" || item.status === "NO_SHOW" || item.status === "CANCELLED",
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

  useFocusCalledEncounter(calledEncounters);
  useShortcuts("HOME", {
    callNext: () => {
      const nextWaiting = waitingEncounters[0];
      if (nextWaiting !== undefined && pendingActionId === null) {
        void handleTransition(nextWaiting, "CALLED");
      }
    },
  });

  const activeRoomLabel = useMemo(() => {
    const firstActive = activeEncounters[0] ?? waitingEncounters[0];
    return firstActive !== undefined ? firstActive.roomName : null;
  }, [activeEncounters, waitingEncounters]);

  return (
    <div className="flex w-full flex-col gap-4">
      {/* Merged Command Strip */}
      <header className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-neutral-200 bg-white px-4 py-3 shadow-xs">
        {/* Left: Title + Date/Room + CRP Badge */}
        <div className="min-w-0 space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-semibold tracking-tight text-neutral-900 sm:text-xl">
              Minha Fila Hoje
            </h2>
            {isPsychologist && (
              <span className="inline-flex items-center gap-1 rounded-full bg-accent-50 px-2.5 py-0.5 text-[11px] font-semibold text-accent-800 ring-1 ring-inset ring-accent-200">
                <LockIcon className="h-3 w-3" />
                Sigilo Psicológico (CRP)
              </span>
            )}
          </div>
          <p className="text-xs text-neutral-500 capitalize">
            {formatBahiaTodayLabel(nowMs)}
            {activeRoomLabel !== null ? (
              <span className="normal-case text-neutral-600">
                {" "}
                • <strong className="font-medium text-neutral-800">{activeRoomLabel}</strong>
              </span>
            ) : null}
            {lastSyncedAt !== null ? (
              <span className="hidden normal-case text-neutral-500 sm:inline">
                {" "}
                • Atualizado às {formatBahiaTime(lastSyncedAt)}
              </span>
            ) : null}
          </p>
        </div>

        <QueueSummaryPills
          waiting={waitingEncounters.length}
          called={calledEncounters.length}
          inProgress={inProgressEncounters.length}
          finished={finishedCount}
        />

        {/* Right: Primary CTA + Compact Refresh */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={!canCallNext}
            onClick={() => {
              const nextPatient = waitingEncounters[0];
              if (nextPatient !== undefined) {
                void handleTransition(nextPatient, "CALLED");
              }
            }}
            className="inline-flex items-center gap-1.5 rounded-xl bg-primary-600 px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-primary-700 focus:outline-none focus:ring-2 focus:ring-primary-600 focus:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <span>Chamar Próximo</span>
            {/* Dimmed on a disabled button, the hint would fail the contrast check: shown only when it works. */}
            {canCallNext && (
              <kbd className="hidden rounded bg-primary-800 px-1.5 py-0.5 font-mono text-[10px] font-medium text-white sm:inline">
                Alt+C
              </kbd>
            )}
          </button>

          <button
            type="button"
            onClick={() => void fetchQueue({ silent: false, detectNewArrivals: false })}
            disabled={isRefreshing}
            className="inline-flex items-center gap-1.5 rounded-xl border border-neutral-200 bg-white px-3 py-2 text-xs font-semibold text-neutral-900 transition hover:bg-primary-50 focus:outline-none focus:ring-2 focus:ring-primary-600 focus:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <RefreshIcon isSpinning={isRefreshing} />
            Atualizar
          </button>
        </div>
      </header>

      {isStreamUnstable && <ConnectionNotice />}

      {/* Missing professional profile notice */}
      {actor.professionalId === null && (
        <div
          role="alert"
          className="rounded-xl border border-warning-200 bg-warning-50 px-4 py-2.5 text-xs text-warning-900"
        >
          Seu usuário ainda não está vinculado a um cadastro de profissional ativo. Solicite à
          administração a associação do seu registro profissional para receber pacientes na fila.
        </div>
      )}

      {/* Conflict / Error Alert Banner */}
      {alert !== null && <QueueAlertBanner alert={alert} onDismiss={() => setAlert(null)} />}

      {/* Always in the DOM, so screen readers announce each new arrival. */}
      <div role="status" aria-live="polite">
        {newArrival !== null && (
          <NewArrivalBanner
            patientDisplayName={newArrival.patientDisplayName}
            queueNumber={newArrival.queueNumber}
            roomName={newArrival.roomName}
            onDismiss={() => setNewArrival(null)}
          />
        )}
      </div>

      {/* Loading Skeleton */}
      {isLoading ? (
        <div className="grid gap-4 lg:grid-cols-12">
          <div className="h-44 animate-pulse rounded-2xl border border-neutral-200 bg-white lg:col-span-5" />
          <div className="h-64 animate-pulse rounded-2xl border border-neutral-200 bg-white lg:col-span-7" />
        </div>
      ) : (
        /* 2-Column Desktop Split */
        <div className="grid items-start gap-4 lg:grid-cols-12">
          {/* Left Column (5 cols): Atendimento Atual + Collapsible Finalizados Hoje */}
          <div className="flex flex-col gap-4 lg:col-span-5">
            {/* Section 1: Atendimento Atual (IN_PROGRESS / CALLED) */}
            <section aria-labelledby="current-encounter-heading" className="space-y-2.5">
              <div className="flex items-center justify-between px-0.5">
                <h2 id="current-encounter-heading" className="text-sm font-bold text-neutral-900">
                  Atendimento Atual
                </h2>
                {activeEncounters.length > 0 && (
                  <span className="text-xs font-medium text-neutral-500">
                    {activeEncounters.length}{" "}
                    {activeEncounters.length === 1 ? "paciente ativo" : "pacientes ativos"}
                  </span>
                )}
              </div>

              {activeEncounters.length === 0 ? (
                <div className="flex flex-col gap-3 rounded-2xl border border-dashed border-neutral-200 bg-neutral-50 p-5">
                  <div className="space-y-1">
                    <p className="text-sm font-semibold text-neutral-900">
                      Nenhum paciente chamado ou em atendimento.
                    </p>
                    <p className="text-xs text-neutral-500">
                      {waitingEncounters.length > 0
                        ? 'Clique em "Chamar" na fila ao lado ou pressione Alt + C.'
                        : "Assim que a recepção encaminhar um paciente, ele aparecerá aqui."}
                    </p>
                  </div>

                  {waitingEncounters[0] !== undefined && (
                    <div>
                      <button
                        type="button"
                        disabled={pendingActionId !== null}
                        onClick={() => {
                          const nextPatient = waitingEncounters[0];
                          if (nextPatient !== undefined) {
                            void handleTransition(nextPatient, "CALLED");
                          }
                        }}
                        className="inline-flex items-center gap-2 rounded-xl bg-primary-600 px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-primary-700 focus:outline-none focus:ring-2 focus:ring-primary-600 focus:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        Chamar Próximo ({waitingEncounters[0].queueNumber})
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-3">
                  {activeEncounters.map((encounter) => (
                    <ActiveEncounterCard
                      key={encounter.id}
                      encounter={encounter}
                      nowMs={nowMs}
                      isBusy={pendingActionId === encounter.id}
                      recordHref={getClinicalRecordHref(encounter.id)}
                      openRecordLabel={openRecordPrimaryLabel}
                      isPsychologist={isPsychologist}
                      isPsychologistOnly={isPsychologistOnly}
                      onTransition={(target, status) => void handleTransition(target, status)}
                    />
                  ))}
                </div>
              )}
            </section>

            {/* Section 3: Finalizados Hoje (FINISHED / NO_SHOW / CANCELLED) — Collapsible */}
            <CompletedTodaySection
              encounters={completedEncounters}
              getRecordHref={getClinicalRecordHref}
            />
          </div>

          {/* Right Column (7 cols): Próximos na Fila immediately above the fold */}
          <WaitingQueueList
            encounters={waitingEncounters}
            nowMs={nowMs}
            highlightedIds={highlightedIds}
            pendingActionId={pendingActionId}
            onTransition={(target, status) => void handleTransition(target, status)}
          />
        </div>
      )}
    </div>
  );
}
