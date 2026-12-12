"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { DateField } from "@/components/ui/date-field";
import { Button, ButtonLink } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { CloseIcon, DownloadIcon, PlusIcon } from "@/components/ui/icons";
import { InlineAlert } from "@/components/ui/inline-alert";
import { LoadingState } from "@/components/ui/loading-state";
import { PageHeader } from "@/components/ui/page-header";
import { Panel } from "@/components/ui/panel";
import { apiFetch } from "@/lib/client/api-fetch";
import { formatLongDatePtBr } from "@/lib/format/dates";
import { CashierSummary } from "./cashier-summary";
import {
  EMPTY_SUMMARY,
  bahiaDateToInstant,
  dailyPaymentsResponseSchema,
  extractApiErrorMessage,
  getTodayBahiaDate,
  pricesResponseSchema,
  readJson,
  receiptHref,
} from "./cashier-types";
import type { DailySummary, PaymentRecord, ServicePrice } from "./cashier-types";
import { formatBrl } from "./money-format";
import { PaymentsTable } from "./payments-table";
import { PriceList } from "./price-list";

// The dialogs load on first use: the page opens on the day's figures (spec 05, ticket 06).
const RegisterPaymentDialog = dynamic(
  () => import("./register-payment-dialog").then((module) => module.RegisterPaymentDialog),
  { ssr: false },
);
const RefundPaymentDialog = dynamic(
  () => import("./refund-payment-dialog").then((module) => module.RefundPaymentDialog),
  { ssr: false },
);
const PriceEditorDialog = dynamic(
  () => import("./price-editor-dialog").then((module) => module.PriceEditorDialog),
  { ssr: false },
);

export interface FinanceiroClientProps {
  readonly isAdmin: boolean;
}

interface Notice {
  readonly message: string;
  readonly receiptPaymentId?: string;
}

type OpenDialog =
  | { readonly kind: "register"; readonly prefill: ServicePrice | null }
  | { readonly kind: "refund"; readonly payment: PaymentRecord }
  | { readonly kind: "price"; readonly price: ServicePrice | null }
  | null;

export function FinanceiroClient({ isAdmin }: FinanceiroClientProps) {
  const todayBahia = useMemo(() => getTodayBahiaDate(), []);
  const [selectedDate, setSelectedDate] = useState(todayBahia);

  const [payments, setPayments] = useState<readonly PaymentRecord[]>([]);
  const [summary, setSummary] = useState<DailySummary>(EMPTY_SUMMARY);
  const [isLoadingPayments, setIsLoadingPayments] = useState(true);
  const [paymentsError, setPaymentsError] = useState<string | null>(null);

  const [prices, setPrices] = useState<readonly ServicePrice[]>([]);
  const [isLoadingPrices, setIsLoadingPrices] = useState(true);
  const [pricesError, setPricesError] = useState<string | null>(null);

  const [notice, setNotice] = useState<Notice | null>(null);
  const [dialog, setDialog] = useState<OpenDialog>(null);

  const loadPayments = useCallback(async (dateValue: string): Promise<void> => {
    setIsLoadingPayments(true);
    setPaymentsError(null);
    try {
      const response = await apiFetch(
        `/api/v1/finance/payments?date=${encodeURIComponent(dateValue)}`,
        { method: "GET", credentials: "same-origin", cache: "no-store" },
      );
      const payload = await readJson(response);
      const parsed = dailyPaymentsResponseSchema.safeParse(payload);
      if (!response.ok || !parsed.success) {
        setPaymentsError(
          extractApiErrorMessage(payload, "Não foi possível carregar os pagamentos do dia."),
        );
        return;
      }
      setPayments(parsed.data.data.payments);
      setSummary(parsed.data.data.summary);
    } catch {
      setPaymentsError("Falha de conexão ao carregar o caixa. Tente novamente.");
    } finally {
      setIsLoadingPayments(false);
    }
  }, []);

  const loadPrices = useCallback(async (): Promise<void> => {
    setIsLoadingPrices(true);
    setPricesError(null);
    try {
      const response = await apiFetch("/api/v1/finance/prices", {
        method: "GET",
        credentials: "same-origin",
        cache: "no-store",
      });
      const payload = await readJson(response);
      const parsed = pricesResponseSchema.safeParse(payload);
      if (!response.ok || !parsed.success) {
        setPricesError(
          extractApiErrorMessage(payload, "Não foi possível carregar a tabela de preços."),
        );
        return;
      }
      setPrices(parsed.data.data);
    } catch {
      setPricesError("Falha de conexão ao carregar a tabela de preços.");
    } finally {
      setIsLoadingPrices(false);
    }
  }, []);

  useEffect(() => {
    void loadPayments(selectedDate);
  }, [loadPayments, selectedDate]);

  useEffect(() => {
    void loadPrices();
  }, [loadPrices]);

  const activePrices = useMemo(() => prices.filter((price) => price.isActive), [prices]);
  const visiblePrices = isAdmin ? prices : activePrices;
  const isToday = selectedDate === todayBahia;
  const longDate = formatLongDatePtBr(bahiaDateToInstant(selectedDate), "sentence-start");
  const csvHref = `/api/v1/finance/payments?date=${encodeURIComponent(selectedDate)}&format=csv`;

  /** Another day of the cashier: the notice about the last action no longer applies. */
  function openDate(date: string): void {
    setNotice(null);
    setSelectedDate(date);
  }

  function openRegister(prefill: ServicePrice | null = null): void {
    setDialog({ kind: "register", prefill });
  }

  function handleRegistered(payment: PaymentRecord): void {
    setDialog(null);
    setNotice({
      message: `Pagamento ${payment.receiptNumber} registrado (${formatBrl(payment.amountCents)}).`,
      receiptPaymentId: payment.id,
    });
    // A payment is always recorded today: show today's cashier.
    const today = getTodayBahiaDate();
    if (selectedDate === today) {
      void loadPayments(today);
    } else {
      setSelectedDate(today);
    }
  }

  function handleRefunded(payment: PaymentRecord): void {
    setDialog(null);
    setNotice({ message: `Pagamento ${payment.receiptNumber} estornado.` });
    void loadPayments(selectedDate);
  }

  function handlePriceSaved(name: string, isNew: boolean): void {
    setDialog(null);
    setNotice({
      message: isNew
        ? `Serviço "${name}" adicionado à tabela de preços.`
        : `Serviço "${name}" atualizado.`,
    });
    void loadPrices();
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Caixa"
        description={isToday ? `${longDate} · hoje` : longDate}
        actions={
          <>
            <div className="flex items-center gap-1">
              <label htmlFor="cashier-date" className="sr-only">
                Data do caixa
              </label>
              <DateField
                id="cashier-date"
                value={selectedDate}
                onValueChange={(nextValue) => {
                  if (nextValue.length === 10) openDate(nextValue);
                }}
                className="h-10 rounded-md border border-neutral-300 bg-white px-3 text-sm tabular-nums text-neutral-900 focus-visible:border-primary-600 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent-600 pointer-coarse:min-h-11"
              />
              {isToday ? null : (
                <Button
                  variant="ghost"
                  onClick={() => {
                    openDate(todayBahia);
                  }}
                >
                  Hoje
                </Button>
              )}
            </div>
            <ButtonLink href={csvHref} target="download" icon={<DownloadIcon />}>
              Exportar CSV
            </ButtonLink>
            <Button
              variant="primary"
              icon={<PlusIcon />}
              onClick={() => {
                openRegister();
              }}
            >
              Registrar pagamento
            </Button>
          </>
        }
      />

      {notice === null ? null : (
        <InlineAlert tone="success">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="min-w-0 flex-1">{notice.message}</span>
            {notice.receiptPaymentId === undefined ? null : (
              <ButtonLink
                href={receiptHref(notice.receiptPaymentId)}
                target="external"
                variant="ghost"
                size="sm"
              >
                Abrir recibo (PDF)
              </ButtonLink>
            )}
            <Button
              variant="ghost"
              size="sm"
              icon={<CloseIcon />}
              aria-label="Fechar aviso"
              onClick={() => {
                setNotice(null);
              }}
            >
              {null}
            </Button>
          </div>
        </InlineAlert>
      )}

      <CashierSummary summary={summary} />

      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
        <div className="min-w-0 lg:col-span-8">
          <Panel
            title="Pagamentos do dia"
            actions={
              <span className="text-sm tabular-nums text-neutral-600">
                {payments.length} {payments.length === 1 ? "lançamento" : "lançamentos"}
              </span>
            }
          >
            {paymentsError !== null ? (
              <div className="flex flex-col items-start gap-3">
                <InlineAlert tone="error">{paymentsError}</InlineAlert>
                <Button
                  size="sm"
                  onClick={() => {
                    void loadPayments(selectedDate);
                  }}
                >
                  Tentar novamente
                </Button>
              </div>
            ) : isLoadingPayments ? (
              <LoadingState label="Carregando pagamentos" rows={4} />
            ) : payments.length === 0 ? (
              <EmptyState
                title="Nenhum pagamento nesta data"
                description="Use “Registrar pagamento” para lançar um recebimento particular e emitir o recibo em PDF."
              />
            ) : (
              <PaymentsTable
                caption={`Pagamentos de ${formatLongDatePtBr(bahiaDateToInstant(selectedDate))}`}
                payments={payments}
                onRefund={(payment) => {
                  setDialog({ kind: "refund", payment });
                }}
              />
            )}
          </Panel>
        </div>

        <div className="min-w-0 lg:col-span-4">
          <Panel
            title="Tabela de preços"
            actions={
              isAdmin ? (
                <Button
                  size="sm"
                  icon={<PlusIcon />}
                  onClick={() => {
                    setDialog({ kind: "price", price: null });
                  }}
                >
                  Novo serviço
                </Button>
              ) : undefined
            }
          >
            {pricesError !== null ? (
              <div className="flex flex-col items-start gap-3">
                <InlineAlert tone="error">{pricesError}</InlineAlert>
                <Button
                  size="sm"
                  onClick={() => {
                    void loadPrices();
                  }}
                >
                  Recarregar
                </Button>
              </div>
            ) : isLoadingPrices ? (
              <LoadingState label="Carregando tabela de preços" rows={3} />
            ) : visiblePrices.length === 0 ? (
              <EmptyState
                title="Nenhum serviço na tabela"
                description="Ainda é possível registrar pagamentos informando serviço e valor."
              />
            ) : (
              <PriceList
                prices={visiblePrices}
                isAdmin={isAdmin}
                onCharge={(price) => {
                  openRegister(price);
                }}
                onEdit={(price) => {
                  setDialog({ kind: "price", price });
                }}
              />
            )}
          </Panel>
        </div>
      </div>

      {dialog?.kind === "register" ? (
        <RegisterPaymentDialog
          prices={activePrices}
          prefill={dialog.prefill}
          onClose={() => {
            setDialog(null);
          }}
          onRegistered={handleRegistered}
        />
      ) : null}
      {dialog?.kind === "refund" ? (
        <RefundPaymentDialog
          payment={dialog.payment}
          onClose={() => {
            setDialog(null);
          }}
          onRefunded={handleRefunded}
        />
      ) : null}
      {isAdmin && dialog?.kind === "price" ? (
        <PriceEditorDialog
          price={dialog.price}
          onClose={() => {
            setDialog(null);
          }}
          onSaved={handlePriceSaved}
        />
      ) : null}
    </div>
  );
}
