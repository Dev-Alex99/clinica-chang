"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { z } from "zod";
import { ExamResultValuesEditor } from "@/components/atendimento/clinical/exam-results/exam-result-values-editor";
import { apiFetch } from "@/lib/client/api-fetch";
import { useLatestRequest } from "@/lib/client/use-latest-request";
import { CHART_ACCESS_REASON_REQUIRED } from "@/lib/clinical/chart-access-reasons";
import { countInboxItems, INBOX_ITEM_KINDS, professionalInboxSchema } from "@/lib/home/inbox-items";
import type { InboxItem, InboxItemKind } from "@/lib/home/inbox-items";
import { publishInboxTotal } from "./inbox-count-store";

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

const linkClass =
  "inline-flex items-center rounded-lg border border-[#C3E7EC] bg-[#E6F6F8] px-2.5 py-1 text-[11px] font-semibold text-[#1E7A84] transition hover:bg-[#D5EFF3] hover:text-[#263547] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84]";
const buttonClass =
  "inline-flex items-center rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 transition hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84] disabled:cursor-not-allowed disabled:opacity-60";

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
      const response = await apiFetch(
        `/api/v1/exam-orders/${encodeURIComponent(item.examOrderId)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status: "REVIEWED" }),
        },
      );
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
          <button
            type="button"
            disabled={isBusy}
            onClick={() => void openDraft(item)}
            aria-label={`${item.kind === "UNSIGNED_DRAFT" ? "Abrir prontuário" : "Abrir sessão"} de ${name}`}
            className={linkClass}
          >
            Abrir
          </button>
        );
      case "EXAM_RESULT_TO_REVIEW":
        return (
          <>
            <button
              type="button"
              disabled={isBusy}
              onClick={() => void openResult(item)}
              aria-label={`Abrir resultado de exame de ${name}`}
              className={linkClass}
            >
              Abrir
            </button>
            {valuesOrderId !== item.examOrderId && (
              <button
                type="button"
                disabled={isBusy}
                onClick={() => void openValues(item)}
                aria-label={`Lançar valores do resultado de exame de ${name}`}
                className={buttonClass}
              >
                Valores
              </button>
            )}
            <button
              type="button"
              disabled={isBusy}
              onClick={() => void markReviewed(item)}
              aria-label={`Marcar como revisado: resultado de exame de ${name}`}
              className={buttonClass}
            >
              Marcar como revisado
            </button>
          </>
        );
      case "PENDING_CONSENT":
        return (
          <>
            <Link href={chartHref} aria-label={`Abrir prontuário de ${name}`} className={linkClass}>
              Abrir
            </Link>
            {item.blocked && (
              <button
                type="button"
                disabled={isBusy}
                onClick={() => void reissueConsent(item)}
                aria-label={`Reenviar TCLE de ${name}`}
                className={buttonClass}
              >
                {isBusy ? "Gerando..." : "Reenviar"}
              </button>
            )}
          </>
        );
      case "INCOMING_REFERRAL":
        return (
          <Link href={chartHref} aria-label={`Abrir prontuário de ${name}`} className={linkClass}>
            Abrir
          </Link>
        );
    }
  }

  const total = items?.length ?? 0;

  return (
    <section
      aria-labelledby="professional-inbox-heading"
      className="space-y-2.5 rounded-2xl border border-[#C3E7EC] bg-white p-4 shadow-xs"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 id="professional-inbox-heading" className="text-sm font-bold text-[#263547]">
          Pendências
        </h2>
        {items !== null && (
          <span className="rounded-full bg-[#E6F6F8] px-2 py-0.5 text-xs font-semibold tabular-nums text-[#263547]">
            {pendingLabel(total)}
          </span>
        )}
      </div>

      <div role="status" aria-live="polite">
        {notice?.kind === "link" && (
          <p className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900">
            {notice.message} <span className="break-all font-mono">{notice.url}</span>
          </p>
        )}
      </div>
      {notice?.kind === "error" && (
        <p
          role="alert"
          className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800"
        >
          {notice.message}
        </p>
      )}

      {items === null ? (
        <div className="h-24 animate-pulse rounded-xl bg-slate-100" />
      ) : total === 0 ? (
        <p className="py-4 text-center text-xs text-slate-500">Nenhuma pendência. Tudo em dia!</p>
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
            <div key={kind} className="space-y-1.5">
              <h3 id={headingId} className="text-xs font-semibold text-slate-600">
                {KIND_HEADINGS[kind]} ({ofKind.length})
              </h3>
              <ul
                aria-labelledby={headingId}
                className="divide-y divide-slate-100 rounded-xl border border-slate-100"
              >
                {ofKind.map((item) => (
                  <li
                    key={itemKey(item)}
                    className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold text-[#263547]">
                        {item.patientDisplayName}
                        {item.kind === "PENDING_CONSENT" && item.blocked && (
                          <span className="ml-1.5 rounded-full bg-rose-50 px-1.5 py-0.5 text-[10px] font-semibold text-rose-800 ring-1 ring-inset ring-rose-200">
                            Bloqueado
                          </span>
                        )}
                        {item.kind === "EXAM_RESULT_TO_REVIEW" && item.criticalValues && (
                          <span className="ml-1.5 rounded-full bg-red-50 px-1.5 py-0.5 text-[10px] font-bold text-red-800 ring-1 ring-inset ring-red-400">
                            Valor crítico
                          </span>
                        )}
                        {item.kind === "EXAM_RESULT_TO_REVIEW" &&
                          item.abnormalValues &&
                          !item.criticalValues && (
                            <span className="ml-1.5 rounded-full bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900 ring-1 ring-inset ring-amber-300">
                              Valores alterados
                            </span>
                          )}
                      </p>
                      <p className="truncate text-[11px] text-slate-500">{itemDetail(item)}</p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">{renderActions(item)}</div>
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
    </section>
  );
}
