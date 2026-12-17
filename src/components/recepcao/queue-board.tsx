"use client";

import { useCallback, useEffect, useState } from "react";
import type { EncounterStatus } from "@/db/schema/enums";
import { useActiveClinicName } from "@/components/layout/active-clinic";
import {
  addDaysToIsoDate,
  formatShortDatePtBr,
  getTodayBahiaDateString,
  QuickScheduleModal,
} from "@/components/shared/quick-schedule-modal";
import { ConnectionNotice } from "@/components/shared/connection-notice";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { PlusIcon, RotateCcwIcon } from "@/components/ui/icons";
import { InlineAlert } from "@/components/ui/inline-alert";
import { LoadingState } from "@/components/ui/loading-state";
import { statusLabel } from "@/components/ui/status-badge";
import { apiFetch } from "@/lib/client/api-fetch";
import { requestFailureMessage } from "@/lib/client/timed-fetch";
import { useLatestRequest } from "@/lib/client/use-latest-request";
import { useQueueStream } from "@/lib/client/use-queue-stream";
import { QueueEncounterCard } from "./queue-board-card";
import type { QueueRemoval } from "./queue-board-card";
import { useQueueDocuments } from "./queue-board-documents";
import type { QueueNotice } from "./queue-board-documents";
import { FinishedToday } from "./queue-board-finished";
import { ReassignForm, reassignDraftOf } from "./queue-board-reassign";
import type { ReassignDraft } from "./queue-board-reassign";
import { internalReferralsResponseSchema, ReferralsStrip } from "./queue-board-referrals";
import type { InternalReferralItemDto, ReferralResolution } from "./queue-board-referrals";
import { WalkInDialog } from "./queue-board-walk-in";
import type { WalkInPrefill } from "./queue-board-walk-in";
import { useReceptionTriage } from "./reception-triage";
import { useQueueProfessionalFilter } from "./use-queue-professional-filter";
import { encountersListResponseSchema, parseApiError } from "./types";
import type { ClinicCatalogDto, EncounterQueueItemDto } from "./types";

export interface QueueBoardProps {
  readonly catalog: ClinicCatalogDto;
  readonly refreshSignal?: number;
  /** Reception may record pre-triage (clinic setting, spec 03 D3). */
  readonly canRecordTriage?: boolean;
}

interface QueueColumn {
  readonly status: Extract<EncounterStatus, "WAITING" | "CALLED" | "IN_PROGRESS">;
  readonly title: string;
  readonly empty: string;
}

const COLUMNS: readonly QueueColumn[] = [
  { status: "WAITING", title: "Aguardando", empty: "Nenhum paciente aguardando." },
  { status: "CALLED", title: "Chamado", empty: "Nenhum paciente chamado no momento." },
  { status: "IN_PROGRESS", title: "Em atendimento", empty: "Nenhum paciente em atendimento." },
];

const CLOSED_STATUSES: readonly EncounterStatus[] = ["FINISHED", "CANCELLED", "NO_SHOW"];

const CONFLICT_NOTICE: QueueNotice = {
  tone: "warning",
  text: "Este atendimento foi atualizado por outro usuário. A fila foi recarregada.",
};

async function readJson(response: Response): Promise<unknown> {
  try {
    return (await response.json()) as unknown;
  } catch {
    return null;
  }
}

export function QueueBoard({
  catalog,
  refreshSignal = 0,
  canRecordTriage = false,
}: QueueBoardProps) {
  const clinicName = useActiveClinicName();
  const [encounters, setEncounters] = useState<EncounterQueueItemDto[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [professionalFilter, setProfessionalFilter] = useQueueProfessionalFilter(
    catalog.professionals,
  );
  const [notice, setNotice] = useState<QueueNotice | null>(null);
  const [busyEncounterId, setBusyEncounterId] = useState<string | null>(null);
  const [reassignDraft, setReassignDraft] = useState<ReassignDraft | null>(null);
  const [pendingReferrals, setPendingReferrals] = useState<InternalReferralItemDto[]>([]);
  const [busyReferralId, setBusyReferralId] = useState<string | null>(null);
  const [schedulingReferral, setSchedulingReferral] = useState<InternalReferralItemDto | null>(
    null,
  );
  const [walkInPrefill, setWalkInPrefill] = useState<WalkInPrefill | null>(null);
  const beginQueueRequest = useLatestRequest();
  const documents = useQueueDocuments(clinicName, setNotice);

  const fetchEncounters = useCallback(
    async (silent = false) => {
      const isLatest = beginQueueRequest();
      if (!silent) {
        setIsLoading(true);
      }
      setLoadError(null);
      try {
        const response = await apiFetch("/api/v1/encounters", {
          credentials: "same-origin",
          cache: "no-store",
        });
        const rawBody = await readJson(response);
        if (!isLatest()) {
          return;
        }
        if (!response.ok) {
          setLoadError(
            parseApiError(rawBody, "Não foi possível carregar a sala de espera.").message,
          );
          return;
        }
        const parsed = encountersListResponseSchema.safeParse(rawBody);
        if (!parsed.success) {
          setLoadError("Formato inesperado ao carregar a fila.");
          return;
        }
        setEncounters(parsed.data.data);
      } catch (error) {
        if (isLatest()) {
          setLoadError(
            requestFailureMessage(error, "Erro de conexão ao atualizar a sala de espera."),
          );
        }
      } finally {
        if (isLatest()) {
          setIsLoading(false);
        }
      }
    },
    [beginQueueRequest],
  );

  const fetchPendingReferrals = useCallback(async () => {
    try {
      const response = await apiFetch("/api/v1/referrals?status=PENDING", {
        credentials: "same-origin",
        cache: "no-store",
      });
      if (!response.ok) {
        return;
      }
      const parsed = internalReferralsResponseSchema.safeParse(await readJson(response));
      if (parsed.success) {
        setPendingReferrals(parsed.data.data);
      }
    } catch {
      // Keep the current referrals on a transient network error.
    }
  }, []);

  const triage = useReceptionTriage(canRecordTriage, (name) => {
    setNotice({ tone: "success", text: `Triagem de ${name} salva.` });
    void fetchEncounters(true);
  });

  useEffect(() => {
    void fetchEncounters(false);
    void fetchPendingReferrals();
  }, [fetchEncounters, fetchPendingReferrals, refreshSignal]);

  // The wait times move every 30 s.
  useEffect(() => {
    const interval = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(interval);
  }, []);

  const { isUnstable: isStreamUnstable } = useQueueStream(() => {
    void fetchEncounters(true);
    void fetchPendingReferrals();
  });

  async function resolveReferral(
    referral: InternalReferralItemDto,
    status: ReferralResolution,
  ): Promise<void> {
    if (busyReferralId !== null) {
      return;
    }
    setNotice(null);
    setBusyReferralId(referral.id);
    try {
      const response = await apiFetch(`/api/v1/referrals/${referral.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ status }),
      });
      const rawBody = await readJson(response);
      if (!response.ok) {
        setNotice({
          tone: "error",
          text: parseApiError(rawBody, "Não foi possível atualizar a solicitação do consultório.")
            .message,
        });
        if (response.status === 409) {
          await fetchPendingReferrals();
        }
        return;
      }
      const outcome = status === "SCHEDULED" ? "marcada como agendada" : "dispensada";
      setNotice({
        tone: "success",
        text: `Solicitação de ${referral.patientDisplayName} ${outcome}.`,
      });
      await fetchPendingReferrals();
    } catch {
      setNotice({
        tone: "error",
        text: "Erro de conexão ao atualizar a solicitação do consultório.",
      });
    } finally {
      setBusyReferralId(null);
    }
  }

  function openWalkIn(): void {
    const prof =
      catalog.professionals.find((item) => item.id === professionalFilter) ??
      catalog.professionals[0];
    setWalkInPrefill({
      patientId: "",
      patientLabel: "",
      professionalId: prof?.id ?? "",
      specialtyId: prof?.specialtyIds[0] ?? catalog.specialties[0]?.id ?? "",
      roomId: prof?.defaultRoomId ?? "",
      referralId: null,
    });
  }

  function openWalkInFromReferral(referral: InternalReferralItemDto): void {
    const targetSpecialty = referral.targetSpecialtyId;
    const prof =
      catalog.professionals.find((p) => p.id === referral.targetProfessionalId) ??
      (targetSpecialty !== null
        ? catalog.professionals.find((p) => p.specialtyIds.includes(targetSpecialty))
        : undefined) ??
      catalog.professionals[0];
    setWalkInPrefill({
      patientId: referral.patientId,
      patientLabel: referral.patientDisplayName,
      professionalId: prof?.id ?? "",
      specialtyId: targetSpecialty ?? prof?.specialtyIds[0] ?? catalog.specialties[0]?.id ?? "",
      roomId: prof?.defaultRoomId ?? "",
      referralId: referral.id,
    });
  }

  /** Posts a queue change; a 409 reloads the queue, as someone else changed it first. */
  async function postEncounterChange(
    encounterId: string,
    path: "transition" | "reassign",
    body: Record<string, unknown>,
    fallback: string,
    success: string,
  ): Promise<void> {
    if (busyEncounterId !== null) {
      return;
    }
    setNotice(null);
    setBusyEncounterId(encounterId);
    try {
      const response = await apiFetch(`/api/v1/encounters/${encounterId}/${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify(body),
      });
      const rawBody = await readJson(response);
      if (response.status === 409) {
        setNotice(CONFLICT_NOTICE);
        setReassignDraft(null);
        await fetchEncounters(true);
        return;
      }
      if (!response.ok) {
        setNotice({ tone: "error", text: parseApiError(rawBody, fallback).message });
        return;
      }
      setReassignDraft(null);
      setNotice({ tone: "success", text: success });
      await fetchEncounters(true);
    } catch (error) {
      setNotice({
        tone: "error",
        text: requestFailureMessage(error, "Erro de conexão ao atualizar o atendimento."),
      });
    } finally {
      setBusyEncounterId(null);
    }
  }

  function removeFromQueue(encounter: EncounterQueueItemDto, targetStatus: QueueRemoval): void {
    const label = statusLabel({ kind: "encounter", status: targetStatus });
    void postEncounterChange(
      encounter.id,
      "transition",
      { targetStatus, version: encounter.version },
      "Não foi possível atualizar o status do atendimento.",
      `${encounter.patientDisplayName} marcado(a) como "${label}".`,
    );
  }

  function submitReassign(draft: ReassignDraft): void {
    void postEncounterChange(
      draft.encounterId,
      "reassign",
      {
        version: draft.version,
        professionalId: draft.professionalId,
        roomId: draft.roomId,
        priorityLevel: draft.priorityLevel,
      },
      "Não foi possível reencaminhar o paciente.",
      "Encaminhamento atualizado.",
    );
  }

  const filtered =
    professionalFilter.length > 0
      ? encounters.filter((item) => item.professionalId === professionalFilter)
      : encounters;
  const byStatus = (status: EncounterStatus) => filtered.filter((item) => item.status === status);
  const finishedItems = filtered.filter((item) => CLOSED_STATUSES.includes(item.status));

  function renderCard(encounter: EncounterQueueItemDto) {
    const isReassigning = reassignDraft?.encounterId === encounter.id;
    const busy = busyEncounterId === encounter.id;
    return (
      <li key={encounter.id}>
        <QueueEncounterCard
          encounter={encounter}
          nowMs={nowMs}
          busy={busy}
          triage={triage}
          onForward={() => setReassignDraft(reassignDraftOf(encounter))}
          onTransition={(status) => removeFromQueue(encounter, status)}
          reassignForm={
            isReassigning && reassignDraft !== null ? (
              <ReassignForm
                draft={reassignDraft}
                catalog={catalog}
                busy={busy}
                onChange={setReassignDraft}
                onCancel={() => setReassignDraft(null)}
                onSubmit={() => submitReassign(reassignDraft)}
              />
            ) : undefined
          }
          documents={
            encounter.status === "IN_PROGRESS"
              ? documents.render(encounter.id, encounter.patientDisplayName)
              : undefined
          }
        />
      </li>
    );
  }

  return (
    <section aria-label="Sala de espera e encaminhamento" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
          <label htmlFor="queue-professional-filter" className="sr-only">
            Filtrar fila por profissional
          </label>
          <select
            id="queue-professional-filter"
            value={professionalFilter}
            onChange={(event) => setProfessionalFilter(event.target.value)}
            className="h-10 max-w-full min-w-0 rounded-md border border-neutral-300 bg-white px-3 text-sm text-neutral-900 focus-visible:border-primary-600 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent-600 pointer-coarse:min-h-11"
          >
            <option value="">Todos os profissionais</option>
            {catalog.professionals.map((prof) => (
              <option key={prof.id} value={prof.id}>
                {prof.displayName}
              </option>
            ))}
          </select>
          <p aria-label="Resumo da fila ao vivo" className="text-sm tabular-nums text-neutral-600">
            {COLUMNS.map(
              (column) => `${byStatus(column.status).length} ${column.title.toLowerCase()}`,
            ).join(" · ")}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            icon={<RotateCcwIcon size="sm" />}
            onClick={() => {
              void fetchEncounters(false);
              void fetchPendingReferrals();
            }}
          >
            Atualizar
          </Button>
          <Button
            variant="primary"
            data-tour="walk-in-check-in"
            icon={<PlusIcon size="sm" />}
            onClick={openWalkIn}
          >
            Check-in avulso
          </Button>
        </div>
      </div>

      {notice !== null && (
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <InlineAlert tone={notice.tone}>{notice.text}</InlineAlert>
          </div>
          <Button size="sm" variant="ghost" onClick={() => setNotice(null)}>
            Fechar
          </Button>
        </div>
      )}
      {isStreamUnstable && <ConnectionNotice />}
      {loadError !== null && <InlineAlert tone="error">{loadError}</InlineAlert>}

      <ReferralsStrip
        referrals={pendingReferrals}
        busyReferralId={busyReferralId}
        onEnqueue={openWalkInFromReferral}
        onSchedule={setSchedulingReferral}
        onResolve={(referral, status) => {
          void resolveReferral(referral, status);
        }}
      />

      <div className="grid gap-4 lg:grid-cols-3">
        {COLUMNS.map((column) => {
          const items = byStatus(column.status);
          const headingId = `queue-column-${column.status}`;
          return (
            <section
              key={column.status}
              aria-labelledby={headingId}
              className="flex min-w-0 flex-col gap-3 rounded-lg bg-neutral-100/70 p-3"
            >
              <div className="flex items-center justify-between gap-2">
                <h2 id={headingId} className="text-base font-semibold text-neutral-900">
                  {column.title}
                </h2>
                <span className="inline-flex min-w-6 items-center justify-center rounded-full bg-white px-2 py-0.5 text-xs font-semibold tabular-nums text-neutral-800">
                  {items.length}
                </span>
              </div>
              {isLoading && encounters.length === 0 ? (
                <LoadingState label="Carregando fila" rows={3} />
              ) : items.length === 0 ? (
                <EmptyState title={column.empty} />
              ) : (
                <ul className="flex flex-col gap-3">{items.map(renderCard)}</ul>
              )}
            </section>
          );
        })}
      </div>

      <FinishedToday
        items={finishedItems}
        renderDocuments={(item) => documents.render(item.id, item.patientDisplayName)}
      />

      {walkInPrefill !== null && (
        <WalkInDialog
          catalog={catalog}
          prefill={walkInPrefill}
          onClose={() => setWalkInPrefill(null)}
          onCheckedIn={(message) => {
            setWalkInPrefill(null);
            setNotice({ tone: "success", text: message });
            void fetchEncounters(true);
            void fetchPendingReferrals();
          }}
        />
      )}
      {schedulingReferral !== null && (
        <QuickScheduleModal
          open={true}
          onClose={() => setSchedulingReferral(null)}
          patientId={schedulingReferral.patientId}
          patientName={schedulingReferral.patientDisplayName}
          defaultDate={
            schedulingReferral.suggestedDays !== null && schedulingReferral.suggestedDays > 0
              ? addDaysToIsoDate(getTodayBahiaDateString(), schedulingReferral.suggestedDays)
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
              ? "Agendar retorno solicitado"
              : "Agendar encaminhamento"
          }
          onScheduled={(result) => {
            setNotice({
              tone: "success",
              text: `Agendamento confirmado para ${schedulingReferral.patientDisplayName} em ${formatShortDatePtBr(result.date)} às ${result.startLabel} (${result.professionalName}).`,
            });
            setSchedulingReferral(null);
            void fetchPendingReferrals();
          }}
        />
      )}
      {triage.dialog}
    </section>
  );
}
