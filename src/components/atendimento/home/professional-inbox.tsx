"use client";

import { useCallback, useEffect, useState } from "react";
import { z } from "zod";
import {
  buildCriticalAckConfirmRequest,
  criticalAckRequiredSchema,
} from "@/components/atendimento/clinical/exam-results/critical-acknowledgment";
import { ExamResultValuesEditor } from "@/components/atendimento/clinical/exam-results/exam-result-values-editor";
import { apiFetch } from "@/lib/client/api-fetch";
import { useLatestRequest } from "@/lib/client/use-latest-request";
import { CHART_ACCESS_REASON_REQUIRED } from "@/lib/clinical/chart-access-reasons";
import { countInboxItems, INBOX_ITEM_KINDS, professionalInboxSchema } from "@/lib/home/inbox-items";
import type { InboxItem, InboxItemKind } from "@/lib/home/inbox-items";
import { publishInboxTotal } from "./inbox-count-store";
import { CriticalBadge } from "@/components/shared/status-badge";
import { Button, ButtonLink } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { InlineAlert } from "@/components/ui/inline-alert";
import { LoadingState } from "@/components/ui/loading-state";
import { Panel } from "@/components/ui/panel";
import { useConfirm } from "@/components/ui/use-confirm";

const BAHIA_TIMEZONE = "America/Bahia";

const inboxResponseSchema = z.object({ data: professionalInboxSchema });
const reissueResponseSchema = z.object({ data: z.object({ path: z.string() }) });
const reviewAccessResponseSchema = z.object({ data: z.object({ patientId: z.string() }) });
const errorResponseSchema = z.object({ error: z.object({ message: z.string() }) });
const reasonRequiredSchema = z.object({
  error: z.object({ code: z.literal(CHART_ACCESS_REASON_REQUIRED) }),
});

const KIND_HEADINGS: Readonly<Record<InboxItemKind, string>> = {
  UNSIGNED_DRAFT: "Prontuários não assinados",
  UNSIGNED_PSYCHOLOGY_DRAFT: "Sessões não assinadas",
  EXAM_RESULT_TO_REVIEW: "Resultados para revisar",
  PENDING_CONSENT: "TCLE aguardando assinatura",
  INCOMING_REFERRAL: "Encaminhamentos recebidos",
};

type Notice =
  | { readonly kind: "error"; readonly message: string }
  | { readonly kind: "link"; readonly message: string; readonly url: string };

function formatDate(value: string): string {
  // A bare `YYYY-MM-DD` is a calendar date: read it at noon UTC so no timezone moves its day.
  const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T12:00:00.000Z` : value);
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: BAHIA_TIMEZONE,
    day: "2-digit",
    month: "2-digit",
  }).format(date);
}

function pendingLabel(total: number): string {
  return total === 1 ? "1 pendência" : `${total} pendências`;
}

/** An exam result with a value beyond a panic limit (ticket 21, L3). */
function isCriticalResult(item: InboxItem): boolean {
  return item.kind === "EXAM_RESULT_TO_REVIEW" && item.criticalValues;
}

function itemKey(item: InboxItem): string {
  switch (item.kind) {
    case "UNSIGNED_DRAFT":
    case "UNSIGNED_PSYCHOLOGY_DRAFT":
      return `${item.kind}:${item.encounterId}`;
    case "EXAM_RESULT_TO_REVIEW":
      return `${item.kind}:${item.examOrderId}`;
    case "PENDING_CONSENT":
      return `${item.kind}:${item.consentTermId}`;
    case "INCOMING_REFERRAL":
      return `${item.kind}:${item.referralId}`;
  }
}

function itemDetail(item: InboxItem): string {
  switch (item.kind) {
    case "UNSIGNED_DRAFT":
    case "UNSIGNED_PSYCHOLOGY_DRAFT":
      return `Atendimento de ${formatDate(item.encounterDate)}`;
    case "EXAM_RESULT_TO_REVIEW":
      return `Resultado de ${formatDate(item.resultDate)}`;
    case "PENDING_CONSENT":
      return `Emitido em ${formatDate(item.createdAt)} • expira em ${formatDate(item.expiresAt)}`;
    case "INCOMING_REFERRAL":
      return `De ${item.fromProfessionalName} • ${formatDate(item.createdAt)}`;
  }
}

async function errorMessageOf(response: Response, fallback: string): Promise<string> {
  const parsed = errorResponseSchema.safeParse(await response.json().catch(() => null));
  return parsed.success ? parsed.data.error.message : fallback;
}

/**
 * The professional's inbox (spec 03, D6): what still needs them, by kind, with the actions that
 * clear it. Every item is metadata from `GET /api/v1/inbox`; the total feeds the navigation badge.
 */
export interface ProfessionalInboxProps {
  /** Where "Abrir" goes once its access is settled; a full navigation by default. */
  readonly navigate?: (href: string) => void;
}

function assignLocation(href: string): void {
  window.location.assign(href);
}

export function ProfessionalInbox({ navigate = assignLocation }: ProfessionalInboxProps = {}) {
  const [items, setItems] = useState<readonly InboxItem[] | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  /** The exam order whose result table is open under its item (spec 04, D4). */
  const [valuesOrderId, setValuesOrderId] = useState<string | null>(null);
  const beginRequest = useLatestRequest();
  const { confirm, confirmDialog } = useConfirm();

  const showItems = useCallback((next: readonly InboxItem[]) => {
    setItems(next);
    publishInboxTotal(countInboxItems(next).total);
  }, []);

  const loadInbox = useCallback(async () => {
    const isLatest = beginRequest();
    try {
      const response = await apiFetch("/api/v1/inbox", { cache: "no-store" });
      if (!isLatest()) {
        return;
      }
      if (!response.ok) {
        setNotice({
          kind: "error",
          message: await errorMessageOf(response, "Não foi possível carregar as pendências."),
        });
        return;
      }
      const parsed = inboxResponseSchema.safeParse(await response.json());
      if (!parsed.success) {
        setNotice({ kind: "error", message: "Resposta inesperada ao carregar as pendências." });
        return;
      }
      showItems(parsed.data.data.items);
    } catch {
      if (isLatest()) {
        setNotice({ kind: "error", message: "Falha de comunicação ao carregar as pendências." });
      }
    }
  }, [beginRequest, showItems]);

  useEffect(() => {
    void loadInbox();
  }, [loadInbox]);

  async function markReviewed(
    item: Extract<InboxItem, { kind: "EXAM_RESULT_TO_REVIEW" }>,
  ): Promise<void> {
    const confirmCritical = () =>
      confirm(buildCriticalAckConfirmRequest(`O resultado de exame de ${item.patientDisplayName}`));
    let acknowledged = false;
    if (item.criticalValues) {
      if (!(await confirmCritical())) {
        return;
      }
      acknowledged = true;
    }

    setBusyKey(itemKey(item));
    setNotice(null);
    try {
      // Reviewing reads the chart: the doctor's own result opens it with EXAM_RESULT_REVIEW (ticket 20).
      const access = await apiFetch(
        `/api/v1/exam-orders/${encodeURIComponent(item.examOrderId)}/review-access`,
        {
          method: "POST",
        },
      );
      if (!access.ok) {
        setNotice({
          kind: "error",
          message: await errorMessageOf(access, "Não foi possível marcar como revisado."),
        });
        return;
      }
      const sendReview = (acknowledgeCriticalValues: boolean) =>
        apiFetch(`/api/v1/exam-orders/${encodeURIComponent(item.examOrderId)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(
            acknowledgeCriticalValues
              ? { status: "REVIEWED", acknowledgeCriticalValues: true }
              : { status: "REVIEWED" },
          ),
        });
      let response = await sendReview(acknowledged);
      if (response.status === 422 && !acknowledged) {
        const body: unknown = await response.json().catch(() => null);
        if (criticalAckRequiredSchema.safeParse(body).success) {
          if (!(await confirmCritical())) {
            void loadInbox();
            return;
          }
          response = await sendReview(true);
        } else {
          const parsedError = errorResponseSchema.safeParse(body);
          setNotice({
            kind: "error",
            message: parsedError.success
              ? parsedError.data.error.message
              : "Não foi possível marcar como revisado.",
          });
          return;
        }
      }
      if (!response.ok) {
        setNotice({
          kind: "error",
          message: await errorMessageOf(response, "Não foi possível marcar como revisado."),
        });
        return;
      }
      showItems((items ?? []).filter((other) => itemKey(other) !== itemKey(item)));
    } catch {
      setNotice({ kind: "error", message: "Falha de comunicação ao marcar como revisado." });
    } finally {
      setBusyKey(null);
    }
  }

  /**
   * "Valores": the doctor types the lab values of a received result right here (spec 04, D4). The
   * review access comes first, as for "Abrir"; a result that is not the doctor's own goes to the
   * chart, which asks for the reason.
   */
  async function openValues(
    item: Extract<InboxItem, { kind: "EXAM_RESULT_TO_REVIEW" }>,
  ): Promise<void> {
    setBusyKey(itemKey(item));
    setNotice(null);
    try {
      const response = await apiFetch(
        `/api/v1/exam-orders/${encodeURIComponent(item.examOrderId)}/review-access`,
        {
          method: "POST",
        },
      );
      const body: unknown = await response.json().catch(() => null);
      if (response.status === 403 && reasonRequiredSchema.safeParse(body).success) {
        navigate(`/pacientes/${encodeURIComponent(item.patientId)}/prontuario`);
        return;
      }
      if (!response.ok) {
        setNotice({ kind: "error", message: "Não foi possível abrir os valores do resultado." });
        return;
      }
      setValuesOrderId(item.examOrderId);
    } catch {
      setNotice({
        kind: "error",
        message: "Falha de comunicação ao abrir os valores do resultado.",
      });
    } finally {
      setBusyKey(null);
    }
  }

  async function openResult(
    item: Extract<InboxItem, { kind: "EXAM_RESULT_TO_REVIEW" }>,
  ): Promise<void> {
    setBusyKey(itemKey(item));
    setNotice(null);
    try {
      const response = await apiFetch(
        `/api/v1/exam-orders/${encodeURIComponent(item.examOrderId)}/review-access`,
        {
          method: "POST",
        },
      );
      const body: unknown = await response.json().catch(() => null);
      const parsed = reviewAccessResponseSchema.safeParse(body);
      // Not the doctor's own result: the chart itself asks for the reason (ticket 09).
      const asksReason = response.status === 403 && reasonRequiredSchema.safeParse(body).success;
      if (asksReason) {
        navigate(`/pacientes/${encodeURIComponent(item.patientId)}/prontuario`);
        return;
      }
      if (!response.ok || !parsed.success) {
        setNotice({ kind: "error", message: "Não foi possível abrir o resultado." });
        return;
      }
      navigate(`/pacientes/${encodeURIComponent(parsed.data.data.patientId)}/prontuario`);
    } catch {
      setNotice({ kind: "error", message: "Falha de comunicação ao abrir o resultado." });
    } finally {
      setBusyKey(null);
    }
  }

  /**
   * Review I7: a draft of an earlier day is outside today's assigned encounter, so the workspace's
   * chart reads need the access to finish it first; the server records it for the own draft only.
   */
  async function openDraft(
    item: Extract<InboxItem, { kind: "UNSIGNED_DRAFT" | "UNSIGNED_PSYCHOLOGY_DRAFT" }>,
  ): Promise<void> {
    setBusyKey(itemKey(item));
    setNotice(null);
    try {
      const response = await apiFetch(
        `/api/v1/encounters/${encodeURIComponent(item.encounterId)}/draft-access`,
        {
          method: "POST",
        },
      );
      const body: unknown = await response.json().catch(() => null);
      if (response.status === 403 && reasonRequiredSchema.safeParse(body).success) {
        navigate(`/pacientes/${encodeURIComponent(item.patientId)}/prontuario`); // signed meanwhile
        return;
      }
      if (!response.ok) {
        setNotice({ kind: "error", message: "Não foi possível abrir o rascunho." });
        return;
      }
      const workspace = `/atendimento/${encodeURIComponent(item.encounterId)}`;
      navigate(item.kind === "UNSIGNED_PSYCHOLOGY_DRAFT" ? `${workspace}/psicologia` : workspace);
    } catch {
      setNotice({ kind: "error", message: "Falha de comunicação ao abrir o rascunho." });
    } finally {
      setBusyKey(null);
    }
  }

  async function reissueConsent(
    item: Extract<InboxItem, { kind: "PENDING_CONSENT" }>,
  ): Promise<void> {
    setBusyKey(itemKey(item));
    setNotice(null);
    try {
      const response = await apiFetch(
        `/api/v1/consents/${encodeURIComponent(item.consentTermId)}/reissue`,
        {
          method: "POST",
        },
      );
      if (!response.ok) {
        setNotice({
          kind: "error",
          message: await errorMessageOf(response, "Não foi possível gerar um novo link."),
        });
        return;
      }
      const parsed = reissueResponseSchema.safeParse(await response.json());
      if (parsed.success) {
        setNotice({
          kind: "link",
          message: `Novo link do TCLE de ${item.patientDisplayName}:`,
          url: `${window.location.origin}${parsed.data.data.path}`,
        });
      }
      await loadInbox();
    } catch {
      setNotice({ kind: "error", message: "Falha de comunicação ao gerar um novo link." });
    } finally {
      setBusyKey(null);
    }
  }

  function renderActions(item: InboxItem) {
    const name = item.patientDisplayName;
    const isBusy = busyKey === itemKey(item);
    const chartHref = `/pacientes/${encodeURIComponent(item.patientId)}/prontuario`;
    switch (item.kind) {
      case "UNSIGNED_DRAFT":
      case "UNSIGNED_PSYCHOLOGY_DRAFT":
        return (
          <Button
            disabled={isBusy}
            onClick={() => void openDraft(item)}
            aria-label={`${item.kind === "UNSIGNED_DRAFT" ? "Abrir prontuário" : "Abrir sessão"} de ${name}`}
            size="sm"
            variant="secondary"
          >
            Abrir
          </Button>
        );
      case "EXAM_RESULT_TO_REVIEW":
        return (
          <>
            <Button
              disabled={isBusy}
              onClick={() => void openResult(item)}
              aria-label={`Abrir resultado de exame de ${name}`}
              size="sm"
              variant="secondary"
            >
              Abrir
            </Button>
            {valuesOrderId !== item.examOrderId && (
              <Button
                disabled={isBusy}
                onClick={() => void openValues(item)}
                aria-label={`Lançar valores do resultado de exame de ${name}`}
                size="sm"
                variant="ghost"
              >
                Valores
              </Button>
            )}
            <Button
              disabled={isBusy}
              onClick={() => void markReviewed(item)}
              aria-label={`Marcar como revisado: resultado de exame de ${name}`}
              size="sm"
              variant="ghost"
            >
              Marcar como revisado
            </Button>
          </>
        );
      case "PENDING_CONSENT":
        return (
          <>
            <ButtonLink href={chartHref} size="sm">
              Abrir <span className="sr-only">prontuário de {name}</span>
            </ButtonLink>
            {item.blocked && (
              <Button
                disabled={isBusy}
                onClick={() => void reissueConsent(item)}
                aria-label={`Reenviar TCLE de ${name}`}
                loading={isBusy}
                size="sm"
                variant="ghost"
              >
                Reenviar
              </Button>
            )}
          </>
        );
      case "INCOMING_REFERRAL":
        return (
          <ButtonLink href={chartHref} size="sm">
            Abrir <span className="sr-only">prontuário de {name}</span>
          </ButtonLink>
        );
    }
  }

  const total = items?.length ?? 0;

  return (
    <Panel
      title="Pendências"
      actions={
        items === null ? undefined : (
          <span className="text-sm font-medium tabular-nums text-neutral-600">
            {pendingLabel(total)}
          </span>
        )
      }
    >
      <div className="flex flex-col gap-4">
        {notice?.kind === "link" && (
          <InlineAlert tone="success">
            {notice.message} <span className="font-mono break-all">{notice.url}</span>
          </InlineAlert>
        )}
        {notice?.kind === "error" && <InlineAlert tone="error">{notice.message}</InlineAlert>}

        {items === null ? (
          <LoadingState label="Carregando pendências" rows={3} />
        ) : total === 0 ? (
          <EmptyState title="Nenhuma pendência." description="Tudo em dia." />
        ) : (
          INBOX_ITEM_KINDS.map((kind) => {
            // A result with a critical value goes to the top of its group (ticket 21, L3).
            const ofKind = items
              .filter((item) => item.kind === kind)
              .toSorted((a, b) => Number(isCriticalResult(b)) - Number(isCriticalResult(a)));
            if (ofKind.length === 0) {
              return null;
            }
            const headingId = `inbox-${kind.toLowerCase()}`;
            return (
              <div key={kind} className="flex flex-col gap-1">
                <h3 id={headingId} className="text-sm font-semibold text-neutral-700">
                  {KIND_HEADINGS[kind]} ({ofKind.length})
                </h3>
                <ul aria-labelledby={headingId} className="divide-y divide-neutral-200">
                  {ofKind.map((item) => (
                    <li
                      key={itemKey(item)}
                      className="flex flex-wrap items-center justify-between gap-2 py-2"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="flex flex-wrap items-center gap-1.5 text-sm font-semibold break-words text-neutral-900">
                          {item.patientDisplayName}
                          {item.kind === "PENDING_CONSENT" && item.blocked && (
                            <span className="rounded-full border border-warning-border bg-warning-bg px-2 py-0.5 text-xs font-medium text-warning-text">
                              Bloqueado
                            </span>
                          )}
                          {item.kind === "EXAM_RESULT_TO_REVIEW" && item.criticalValues && (
                            <CriticalBadge />
                          )}
                          {item.kind === "EXAM_RESULT_TO_REVIEW" &&
                            item.abnormalValues &&
                            !item.criticalValues && (
                              <span className="rounded-full border border-warning-border bg-warning-bg px-2 py-0.5 text-xs font-medium text-warning-text">
                                Valores alterados
                              </span>
                            )}
                        </p>
                        <p className="text-xs text-neutral-600">{itemDetail(item)}</p>
                      </div>
                      <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                        {renderActions(item)}
                      </div>
                      {item.kind === "EXAM_RESULT_TO_REVIEW" &&
                        valuesOrderId === item.examOrderId && (
                          <div className="basis-full">
                            <ExamResultValuesEditor
                              examOrderId={item.examOrderId}
                              onSaved={() => {
                                setValuesOrderId(null);
                                void loadInbox();
                              }}
                              onCancel={() => {
                                setValuesOrderId(null);
                              }}
                            />
                          </div>
                        )}
                    </li>
                  ))}
                </ul>
              </div>
            );
          })
        )}
      </div>
      {confirmDialog}
    </Panel>
  );
}
