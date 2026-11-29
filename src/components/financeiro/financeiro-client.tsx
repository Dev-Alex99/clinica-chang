"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";
import type { PaymentMethod, PaymentStatus } from "@/db/schema/enums";

export interface FinanceiroClientProps {
  readonly isAdmin: boolean;
}

interface PaymentRecord {
  readonly id: string;
  readonly receiptNumber: string;
  readonly patientId: string;
  readonly patientDisplayName: string;
  readonly appointmentId: string | null;
  readonly encounterId: string | null;
  readonly serviceName: string;
  readonly amountCents: number;
  readonly paymentMethod: PaymentMethod;
  readonly status: PaymentStatus;
  readonly notes: string | null;
  readonly receivedByUserId: string;
  readonly receivedByName: string;
  readonly paidAt: string;
  readonly cancelledAt: string | null;
  readonly cancellationReason: string | null;
  readonly createdAt: string;
}

interface DailySummary {
  readonly totalPaidCents: number;
  readonly countPaid: number;
  readonly countCancelled: number;
  readonly byMethod: Readonly<Record<PaymentMethod, number>>;
}

interface DailyPaymentsResponseData {
  readonly dateBahia: string;
  readonly payments: readonly PaymentRecord[];
  readonly summary: DailySummary;
}

interface ServicePriceRecord {
  readonly id: string;
  readonly name: string;
  readonly specialtyId: string | null;
  readonly specialtyName: string | null;
  readonly amountCents: number;
  readonly isActive: boolean;
  readonly createdAt: string;
  readonly updatedAt: string;
}

interface PatientSearchItem {
  readonly id: string;
  readonly cpf: string | null;
  readonly fullName: string;
  readonly socialName: string | null;
  readonly phone: string;
}

interface ApiErrorPayload {
  readonly error?: {
    readonly code?: string;
    readonly message?: string;
    readonly details?: readonly {
      readonly path?: string;
      readonly message?: string;
    }[];
  };
}

interface BannerState {
  readonly tone: "success" | "error";
  readonly message: string;
  readonly receiptPaymentId?: string;
  readonly receiptNumber?: string;
}

const PAYMENT_METHOD_OPTIONS: readonly {
  readonly value: PaymentMethod;
  readonly label: string;
  readonly shortLabel: string;
}[] = [
  { value: "PIX", label: "Pix", shortLabel: "Pix" },
  { value: "CREDIT_CARD", label: "Cartão Crédito", shortLabel: "Crédito" },
  { value: "DEBIT_CARD", label: "Cartão Débito", shortLabel: "Débito" },
  { value: "CASH", label: "Dinheiro", shortLabel: "Dinheiro" },
  { value: "TRANSFER", label: "Transferência", shortLabel: "Transferência" },
];

const PAYMENT_METHOD_LABELS: Readonly<Record<PaymentMethod, string>> = {
  PIX: "Pix",
  CREDIT_CARD: "Cartão Crédito",
  DEBIT_CARD: "Cartão Débito",
  CASH: "Dinheiro",
  TRANSFER: "Transferência",
};

const EMPTY_SUMMARY: DailySummary = {
  totalPaidCents: 0,
  countPaid: 0,
  countCancelled: 0,
  byMethod: {
    PIX: 0,
    CREDIT_CARD: 0,
    DEBIT_CARD: 0,
    CASH: 0,
    TRANSFER: 0,
  },
};

function getTodayBahiaDate(): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Bahia",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());

  const year = parts.find((part) => part.type === "year")?.value ?? "2026";
  const month = parts.find((part) => part.type === "month")?.value ?? "01";
  const day = parts.find((part) => part.type === "day")?.value ?? "01";
  return `${year}-${month}-${day}`;
}

function formatBrl(amountCents: number): string {
  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
  }).format(amountCents / 100);
}

function formatBrlInput(amountCents: number): string {
  return (amountCents / 100).toFixed(2).replace(".", ",");
}

function parseBrlToCents(raw: string): number | null {
  const cleaned = raw.replace(/R\$/gi, "").replace(/\s+/g, "").trim();
  if (cleaned.length === 0) {
    return null;
  }

  let normalized = cleaned;
  if (cleaned.includes(",")) {
    normalized = cleaned.replace(/\./g, "").replace(",", ".");
  } else {
    const dotParts = cleaned.split(".");
    if (dotParts.length > 2) {
      normalized = cleaned.replace(/\./g, "");
    }
  }

  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) {
    return null;
  }

  const parsed = Number(normalized);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return null;
  }

  const cents = Math.round(parsed * 100);
  if (cents <= 0 || cents > 100_000_000) {
    return null;
  }

  return cents;
}

function formatTimeBahia(isoDate: string): string {
  const parsed = new Date(isoDate);
  if (Number.isNaN(parsed.getTime())) {
    return "--:--";
  }

  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Bahia",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(parsed);
}

function formatCpf(cpf: string | null): string | null {
  if (cpf === null) {
    return null;
  }
  const digits = cpf.replace(/\D/g, "");
  if (digits.length !== 11) {
    return cpf;
  }
  return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9, 11)}`;
}

function resolvePatientName(patient: PatientSearchItem): string {
  const social = patient.socialName?.trim() ?? "";
  return social.length > 0 ? social : patient.fullName.trim();
}

function extractApiErrorMessage(payload: unknown, fallback: string): string {
  if (typeof payload !== "object" || payload === null) {
    return fallback;
  }
  const typed = payload as ApiErrorPayload;
  const firstDetail = typed.error?.details?.[0]?.message;
  if (typeof firstDetail === "string" && firstDetail.trim().length > 0) {
    return firstDetail;
  }
  if (typeof typed.error?.message === "string" && typed.error.message.trim().length > 0) {
    return typed.error.message;
  }
  return fallback;
}

export function FinanceiroClient({ isAdmin }: FinanceiroClientProps) {
  const todayBahia = useMemo(() => getTodayBahiaDate(), []);
  const [selectedDate, setSelectedDate] = useState<string>(todayBahia);

  const [payments, setPayments] = useState<readonly PaymentRecord[]>([]);
  const [summary, setSummary] = useState<DailySummary>(EMPTY_SUMMARY);
  const [isLoadingPayments, setIsLoadingPayments] = useState<boolean>(true);
  const [paymentsError, setPaymentsError] = useState<string | null>(null);

  const [prices, setPrices] = useState<readonly ServicePriceRecord[]>([]);
  const [isLoadingPrices, setIsLoadingPrices] = useState<boolean>(true);
  const [pricesError, setPricesError] = useState<string | null>(null);
  const [isPricesOpen, setIsPricesOpen] = useState<boolean>(true);

  const [banner, setBanner] = useState<BannerState | null>(null);

  // Payment creation modal state
  const [isCreateModalOpen, setIsCreateModalOpen] = useState<boolean>(false);
  const [patientQuery, setPatientQuery] = useState<string>("");
  const [patientResults, setPatientResults] = useState<readonly PatientSearchItem[]>([]);
  const [isSearchingPatients, setIsSearchingPatients] = useState<boolean>(false);
  const [patientSearchError, setPatientSearchError] = useState<string | null>(null);
  const [selectedPatient, setSelectedPatient] = useState<PatientSearchItem | null>(null);
  const [serviceName, setServiceName] = useState<string>("");
  const [amountInput, setAmountInput] = useState<string>("");
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("PIX");
  const [notes, setNotes] = useState<string>("");
  const [createError, setCreateError] = useState<string | null>(null);
  const [isSubmittingPayment, setIsSubmittingPayment] = useState<boolean>(false);

  // Cancellation modal state
  const [cancellingPayment, setCancellingPayment] = useState<PaymentRecord | null>(null);
  const [cancelReason, setCancelReason] = useState<string>("");
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [isSubmittingCancel, setIsSubmittingCancel] = useState<boolean>(false);

  // Admin price editor modal state
  const [isPriceModalOpen, setIsPriceModalOpen] = useState<boolean>(false);
  const [editingPriceId, setEditingPriceId] = useState<string | null>(null);
  const [priceNameInput, setPriceNameInput] = useState<string>("");
  const [priceAmountInput, setPriceAmountInput] = useState<string>("");
  const [priceIsActive, setPriceIsActive] = useState<boolean>(true);
  const [priceFormError, setPriceFormError] = useState<string | null>(null);
  const [isSubmittingPrice, setIsSubmittingPrice] = useState<boolean>(false);

  const patientInputRef = useRef<HTMLInputElement | null>(null);

  const activePrices = useMemo(
    () => prices.filter((price) => price.isActive),
    [prices],
  );

  const cardTotalCents = summary.byMethod.CREDIT_CARD + summary.byMethod.DEBIT_CARD;
  const isTodaySelected = selectedDate === todayBahia;

  const loadPayments = useCallback(async (dateValue: string): Promise<void> => {
    setIsLoadingPayments(true);
    setPaymentsError(null);

    try {
      const response = await fetch(
        `/api/v1/finance/payments?date=${encodeURIComponent(dateValue)}`,
        {
          method: "GET",
          credentials: "same-origin",
          cache: "no-store",
        },
      );

      const payload: unknown = await response.json();
      if (!response.ok) {
        setPaymentsError(
          extractApiErrorMessage(
            payload,
            "Não foi possível carregar os pagamentos do dia.",
          ),
        );
        return;
      }

      const data = (payload as { data?: DailyPaymentsResponseData }).data;
      if (data === undefined) {
        setPaymentsError("Resposta inesperada ao carregar o caixa diário.");
        return;
      }

      setPayments(data.payments);
      setSummary(data.summary);
    } catch {
      setPaymentsError("Falha de conexão ao consultar o caixa diário. Tente novamente.");
    } finally {
      setIsLoadingPayments(false);
    }
  }, []);

  const loadPrices = useCallback(async (): Promise<void> => {
    setIsLoadingPrices(true);
    setPricesError(null);

    try {
      const response = await fetch("/api/v1/finance/prices", {
        method: "GET",
        credentials: "same-origin",
        cache: "no-store",
      });

      const payload: unknown = await response.json();
      if (!response.ok) {
        setPricesError(
          extractApiErrorMessage(payload, "Não foi possível carregar a tabela de preços."),
        );
        return;
      }

      const data = (payload as { data?: readonly ServicePriceRecord[] }).data;
      setPrices(data ?? []);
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

  // Debounced patient search inside "+ Registrar Pagamento" modal
  useEffect(() => {
    if (!isCreateModalOpen || selectedPatient !== null) {
      return;
    }

    const trimmed = patientQuery.trim();
    if (trimmed.length < 2) {
      setPatientResults([]);
      setPatientSearchError(null);
      setIsSearchingPatients(false);
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setIsSearchingPatients(true);
      setPatientSearchError(null);

      void (async () => {
        try {
          const response = await fetch(
            `/api/v1/patients?q=${encodeURIComponent(trimmed)}&limit=8`,
            {
              method: "GET",
              credentials: "same-origin",
              cache: "no-store",
              signal: controller.signal,
            },
          );
          const payload: unknown = await response.json();
          if (!response.ok) {
            setPatientSearchError(
              extractApiErrorMessage(payload, "Não foi possível buscar pacientes."),
            );
            setPatientResults([]);
            return;
          }

          const items = (payload as { data?: readonly PatientSearchItem[] }).data ?? [];
          setPatientResults(items);
        } catch (error: unknown) {
          if (error instanceof DOMException && error.name === "AbortError") {
            return;
          }
          setPatientSearchError("Falha de conexão ao buscar pacientes.");
          setPatientResults([]);
        } finally {
          setIsSearchingPatients(false);
        }
      })();
    }, 220);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [isCreateModalOpen, patientQuery, selectedPatient]);

  // Escape key handler for open modals
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key !== "Escape") {
        return;
      }
      if (isCreateModalOpen && !isSubmittingPayment) {
        setIsCreateModalOpen(false);
      } else if (cancellingPayment !== null && !isSubmittingCancel) {
        setCancellingPayment(null);
      } else if (isPriceModalOpen && !isSubmittingPrice) {
        setIsPriceModalOpen(false);
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [
    cancellingPayment,
    isCreateModalOpen,
    isPriceModalOpen,
    isSubmittingCancel,
    isSubmittingPayment,
    isSubmittingPrice,
  ]);

  function openCreatePaymentModal(prefillPrice?: ServicePriceRecord): void {
    setSelectedPatient(null);
    setPatientQuery("");
    setPatientResults([]);
    setPatientSearchError(null);
    setServiceName(prefillPrice !== undefined ? prefillPrice.name : "");
    setAmountInput(
      prefillPrice !== undefined ? formatBrlInput(prefillPrice.amountCents) : "",
    );
    setPaymentMethod("PIX");
    setNotes("");
    setCreateError(null);
    setIsCreateModalOpen(true);

    window.setTimeout(() => {
      patientInputRef.current?.focus();
    }, 40);
  }

  function handleSelectQuickPrice(price: ServicePriceRecord): void {
    setServiceName(price.name);
    setAmountInput(formatBrlInput(price.amountCents));
    setCreateError(null);
  }

  async function handleCreatePaymentSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setCreateError(null);

    if (selectedPatient === null) {
      setCreateError("Selecione um paciente para registrar o pagamento.");
      return;
    }

    const trimmedService = serviceName.trim();
    if (trimmedService.length < 2) {
      setCreateError("Informe a descrição do serviço (mínimo 2 caracteres).");
      return;
    }

    const amountCents = parseBrlToCents(amountInput);
    if (amountCents === null) {
      setCreateError("Informe um valor válido em reais (ex.: 150,00).");
      return;
    }

    setIsSubmittingPayment(true);
    try {
      const response = await fetch("/api/v1/finance/payments", {
        method: "POST",
        credentials: "same-origin",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          patientId: selectedPatient.id,
          serviceName: trimmedService,
          amountCents,
          paymentMethod,
          notes: notes.trim().length > 0 ? notes.trim() : null,
        }),
      });

      const payload: unknown = await response.json();
      if (!response.ok) {
        setCreateError(
          extractApiErrorMessage(payload, "Não foi possível registrar o pagamento."),
        );
        return;
      }

      const created = (payload as { data?: PaymentRecord }).data;
      setIsCreateModalOpen(false);
      setBanner(
        created !== undefined
          ? {
              tone: "success",
              message: `Pagamento ${created.receiptNumber} registrado (${formatBrl(created.amountCents)}).`,
              receiptPaymentId: created.id,
              receiptNumber: created.receiptNumber,
            }
          : {
              tone: "success",
              message: "Pagamento registrado com sucesso.",
            },
      );

      const currentToday = getTodayBahiaDate();
      if (selectedDate !== currentToday) {
        setSelectedDate(currentToday);
      } else {
        await loadPayments(selectedDate);
      }
    } catch {
      setCreateError("Falha de conexão ao salvar o pagamento. Tente novamente.");
    } finally {
      setIsSubmittingPayment(false);
    }
  }

  function openCancelModal(payment: PaymentRecord): void {
    setCancellingPayment(payment);
    setCancelReason("");
    setCancelError(null);
  }

  async function handleCancelPaymentSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (cancellingPayment === null) {
      return;
    }

    const trimmedReason = cancelReason.trim();
    if (trimmedReason.length < 3) {
      setCancelError("Informe o motivo do estorno ou cancelamento (mínimo 3 caracteres).");
      return;
    }

    setCancelError(null);
    setIsSubmittingCancel(true);

    try {
      const response = await fetch(
        `/api/v1/finance/payments/${encodeURIComponent(cancellingPayment.id)}`,
        {
          method: "PATCH",
          credentials: "same-origin",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ reason: trimmedReason }),
        },
      );

      const payload: unknown = await response.json();
      if (!response.ok) {
        setCancelError(
          extractApiErrorMessage(payload, "Não foi possível cancelar o pagamento."),
        );
        return;
      }

      const receiptNum = cancellingPayment.receiptNumber;
      setCancellingPayment(null);
      setBanner({
        tone: "success",
        message: `Pagamento ${receiptNum} estornado e cancelado com sucesso.`,
      });
      await loadPayments(selectedDate);
    } catch {
      setCancelError("Falha de conexão ao estornar o pagamento. Tente novamente.");
    } finally {
      setIsSubmittingCancel(false);
    }
  }

  function openNewPriceModal(): void {
    setEditingPriceId(null);
    setPriceNameInput("");
    setPriceAmountInput("");
    setPriceIsActive(true);
    setPriceFormError(null);
    setIsPriceModalOpen(true);
  }

  function openEditPriceModal(price: ServicePriceRecord): void {
    setEditingPriceId(price.id);
    setPriceNameInput(price.name);
    setPriceAmountInput(formatBrlInput(price.amountCents));
    setPriceIsActive(price.isActive);
    setPriceFormError(null);
    setIsPriceModalOpen(true);
  }

  async function handleSavePriceSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setPriceFormError(null);

    const trimmedName = priceNameInput.trim();
    if (trimmedName.length < 2) {
      setPriceFormError("Informe o nome do serviço (mínimo 2 caracteres).");
      return;
    }

    const amountCents = parseBrlToCents(priceAmountInput);
    if (amountCents === null) {
      setPriceFormError("Informe um valor válido em reais (ex.: 180,00).");
      return;
    }

    setIsSubmittingPrice(true);
    try {
      const body: {
        id?: string;
        name: string;
        amountCents: number;
        isActive: boolean;
      } = {
        name: trimmedName,
        amountCents,
        isActive: priceIsActive,
      };
      if (editingPriceId !== null) {
        body.id = editingPriceId;
      }

      const response = await fetch("/api/v1/finance/prices", {
        method: "POST",
        credentials: "same-origin",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      });

      const payload: unknown = await response.json();
      if (!response.ok) {
        setPriceFormError(
          extractApiErrorMessage(payload, "Não foi possível salvar o serviço na tabela."),
        );
        return;
      }

      setIsPriceModalOpen(false);
      setBanner({
        tone: "success",
        message:
          editingPriceId !== null
            ? `Serviço "${trimmedName}" atualizado na tabela de preços.`
            : `Serviço "${trimmedName}" adicionado à tabela de preços.`,
      });
      await loadPrices();
    } catch {
      setPriceFormError("Falha de conexão ao salvar o serviço. Tente novamente.");
    } finally {
      setIsSubmittingPrice(false);
    }
  }

  const csvExportHref = `/api/v1/finance/payments?date=${encodeURIComponent(selectedDate)}&format=csv`;
  const visiblePrices = isAdmin ? prices : activePrices;

  return (
    <div className="space-y-4">
      {/* Compact Top Bar */}
      <section className="rounded-xl border border-[#C3E7EC] bg-white px-4 py-3 shadow-[0_1px_2px_rgba(38,53,71,0.04)]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-lg font-bold tracking-tight text-[#263547]">
              Caixa Particular
            </h1>

            <div className="flex items-center gap-1.5">
              <label htmlFor="caixa-date-picker" className="sr-only">
                Data do caixa (horário da Bahia)
              </label>
              <input
                id="caixa-date-picker"
                type="date"
                value={selectedDate}
                onChange={(event) => {
                  const nextDate = event.target.value;
                  if (nextDate.length === 10) {
                    setSelectedDate(nextDate);
                  }
                }}
                className="min-h-9 rounded-lg border border-[#C3E7EC] bg-[#F4FAFB] px-2.5 py-1.5 text-sm font-medium tabular-nums text-[#263547] transition-colors hover:border-[#9ED8DF] focus:border-[#1E7A84] focus:bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84]/30"
              />
              <button
                type="button"
                onClick={() => {
                  setSelectedDate(todayBahia);
                }}
                disabled={isTodaySelected}
                className="inline-flex min-h-9 items-center rounded-lg border border-[#C3E7EC] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#1E7A84] transition-colors hover:border-[#9ED8DF] hover:bg-[#E6F6F8] hover:text-[#263547] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84] disabled:cursor-default disabled:border-[#E6F6F8] disabled:bg-[#F4FAFB] disabled:text-[#263547]/45"
              >
                Hoje
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <a
              href={csvExportHref}
              download
              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[#C3E7EC] bg-white px-3 py-1.5 text-sm font-semibold text-[#263547] transition-colors hover:border-[#9ED8DF] hover:bg-[#E6F6F8] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84]"
            >
              <svg
                aria-hidden="true"
                className="h-4 w-4 text-[#1E7A84]"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                <polyline points="7 10 12 15 17 10" />
                <line x1="12" y1="15" x2="12" y2="3" />
              </svg>
              <span>Exportar CSV (Excel)</span>
            </a>

            <button
              type="button"
              onClick={() => {
                openCreatePaymentModal();
              }}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-[#263547] px-3.5 py-1.5 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-[#1B2735] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84] focus-visible:ring-offset-1"
            >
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
                <line x1="12" y1="5" x2="12" y2="19" />
                <line x1="5" y1="12" x2="19" y2="12" />
              </svg>
              <span>Registrar Pagamento</span>
            </button>
          </div>
        </div>
      </section>

      {/* Feedback Banner */}
      {banner !== null && (
        <div
          role={banner.tone === "error" ? "alert" : "status"}
          className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-2.5 text-sm ${
            banner.tone === "success"
              ? "border-[#9ED8DF] bg-[#E6F6F8] text-[#263547]"
              : "border-rose-200 bg-rose-50 text-rose-900"
          }`}
        >
          <div className="flex flex-wrap items-center gap-3">
            <span className="font-medium">{banner.message}</span>
            {banner.receiptPaymentId !== undefined && (
              <a
                href={`/api/v1/finance/payments/${encodeURIComponent(banner.receiptPaymentId)}/receipt`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 rounded-md border border-[#1E7A84]/30 bg-white px-2.5 py-1 text-xs font-semibold text-[#1E7A84] transition-colors hover:bg-[#263547] hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84]"
              >
                <span>Abrir Recibo PDF</span>
              </a>
            )}
          </div>
          <button
            type="button"
            onClick={() => {
              setBanner(null);
            }}
            aria-label="Fechar aviso"
            className="rounded-md p-1 text-[#263547]/70 transition-colors hover:bg-white/70 hover:text-[#263547] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84]"
          >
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
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>
      )}

      {/* Compact Daily Summary Strip */}
      <section
        aria-label="Resumo financeiro do dia"
        className="grid grid-cols-2 overflow-hidden rounded-xl border border-[#C3E7EC] bg-white shadow-[0_1px_2px_rgba(38,53,71,0.04)] sm:grid-cols-3 lg:grid-cols-5"
      >
        <div className="border-b border-r border-[#E6F6F8] bg-[#E6F6F8]/65 px-4 py-3 sm:border-b-0">
          <p className="text-xs font-semibold text-[#1E7A84]">Total Recebido (R$)</p>
          <p className="mt-1 text-xl font-bold tabular-nums tracking-tight text-[#263547]">
            {formatBrl(summary.totalPaidCents)}
          </p>
          {summary.byMethod.TRANSFER > 0 && (
            <p className="mt-0.5 text-xs tabular-nums text-[#263547]/70">
              Transferência: {formatBrl(summary.byMethod.TRANSFER)}
            </p>
          )}
        </div>

        <div className="border-b border-[#E6F6F8] px-4 py-3 sm:border-b-0 sm:border-r">
          <p className="text-xs font-semibold text-[#263547]/70">Pix</p>
          <p className="mt-1 text-lg font-bold tabular-nums text-[#263547]">
            {formatBrl(summary.byMethod.PIX)}
          </p>
        </div>

        <div className="border-b border-r border-[#E6F6F8] px-4 py-3 sm:border-b-0">
          <p className="text-xs font-semibold text-[#263547]/70">Cartão (Créd/Déb)</p>
          <p className="mt-1 text-lg font-bold tabular-nums text-[#263547]">
            {formatBrl(cardTotalCents)}
          </p>
          {cardTotalCents > 0 && (
            <p className="mt-0.5 text-[11px] tabular-nums text-[#263547]/65">
              Créd {formatBrl(summary.byMethod.CREDIT_CARD)} · Déb{" "}
              {formatBrl(summary.byMethod.DEBIT_CARD)}
            </p>
          )}
        </div>

        <div className="border-b border-[#E6F6F8] px-4 py-3 sm:border-b-0 lg:border-r">
          <p className="text-xs font-semibold text-[#263547]/70">Dinheiro</p>
          <p className="mt-1 text-lg font-bold tabular-nums text-[#263547]">
            {formatBrl(summary.byMethod.CASH)}
          </p>
        </div>

        <div className="col-span-2 px-4 py-3 sm:col-span-1">
          <p className="text-xs font-semibold text-[#263547]/70">Atendimentos Pagos</p>
          <div className="mt-1 flex items-baseline gap-2">
            <p className="text-lg font-bold tabular-nums text-[#263547]">
              {summary.countPaid}
            </p>
            {summary.countCancelled > 0 && (
              <span className="text-xs font-medium tabular-nums text-rose-700">
                ({summary.countCancelled}{" "}
                {summary.countCancelled === 1 ? "estornado" : "estornados"})
              </span>
            )}
          </div>
        </div>
      </section>

      {/* Main Operate Grid: Daily Payments Table + Price Table */}
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-12">
        {/* Pagamentos do Dia */}
        <section className="overflow-hidden rounded-xl border border-[#C3E7EC] bg-white shadow-[0_1px_2px_rgba(38,53,71,0.04)] lg:col-span-8">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E6F6F8] px-4 py-3">
            <h2 className="text-sm font-bold text-[#263547]">Pagamentos do Dia</h2>
            <span className="text-xs font-medium tabular-nums text-[#263547]/65">
              {payments.length}{" "}
              {payments.length === 1 ? "lançamento" : "lançamentos"}
            </span>
          </div>

          {paymentsError !== null ? (
            <div className="flex flex-col items-start gap-3 px-4 py-6">
              <p className="text-sm font-medium text-rose-800">{paymentsError}</p>
              <button
                type="button"
                onClick={() => {
                  void loadPayments(selectedDate);
                }}
                className="inline-flex min-h-9 items-center rounded-lg border border-[#C3E7EC] bg-white px-3 py-1.5 text-xs font-semibold text-[#263547] transition-colors hover:bg-[#E6F6F8]"
              >
                Tentar novamente
              </button>
            </div>
          ) : isLoadingPayments ? (
            <div className="space-y-2.5 px-4 py-5">
              {[0, 1, 2, 3].map((rowIndex) => (
                <div
                  key={rowIndex}
                  className="h-10 animate-pulse rounded-lg bg-[#E6F6F8]/70"
                />
              ))}
            </div>
          ) : payments.length === 0 ? (
            <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
              <p className="text-sm font-semibold text-[#263547]">
                Nenhum pagamento registrado nesta data
              </p>
              <p className="mt-1 max-w-sm text-xs text-[#263547]/70">
                Lance um recebimento particular para emitir o recibo em PDF e atualizar o
                fechamento do caixa.
              </p>
              <button
                type="button"
                onClick={() => {
                  openCreatePaymentModal();
                }}
                className="mt-4 inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-[#263547] px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#1B2735] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84]"
              >
                <span>+ Registrar Pagamento</span>
              </button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-[#E6F6F8] text-left text-sm">
                <thead>
                  <tr className="bg-[#F4FAFB] text-xs font-semibold text-[#263547]/75">
                    <th scope="col" className="whitespace-nowrap px-3.5 py-2.5">
                      Recibo
                    </th>
                    <th scope="col" className="whitespace-nowrap px-3 py-2.5">
                      Hora
                    </th>
                    <th scope="col" className="px-3 py-2.5">
                      Paciente
                    </th>
                    <th scope="col" className="px-3 py-2.5">
                      Serviço
                    </th>
                    <th scope="col" className="whitespace-nowrap px-3 py-2.5">
                      Forma
                    </th>
                    <th scope="col" className="whitespace-nowrap px-3 py-2.5 text-right">
                      Valor
                    </th>
                    <th scope="col" className="whitespace-nowrap px-3 py-2.5">
                      Status
                    </th>
                    <th scope="col" className="whitespace-nowrap px-3.5 py-2.5 text-right">
                      Ações
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E6F6F8]">
                  {payments.map((payment) => {
                    const isCancelled = payment.status === "CANCELLED";
                    return (
                      <tr
                        key={payment.id}
                        className={`transition-colors ${
                          isCancelled ? "bg-rose-50/35" : "hover:bg-[#F4FAFB]/80"
                        }`}
                      >
                        <td className="whitespace-nowrap px-3.5 py-2.5 font-mono text-xs font-semibold tabular-nums text-[#263547]">
                          {payment.receiptNumber}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-xs font-medium tabular-nums text-[#263547]/80">
                          {formatTimeBahia(payment.paidAt)}
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="font-semibold text-[#263547]">
                            {payment.patientDisplayName}
                          </div>
                          {payment.notes !== null && payment.notes.length > 0 && (
                            <p className="mt-0.5 max-w-[220px] truncate text-xs text-[#263547]/65">
                              {payment.notes}
                            </p>
                          )}
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="text-sm text-[#263547]">
                            {payment.serviceName}
                          </div>
                          {isCancelled && payment.cancellationReason !== null && (
                            <p className="mt-0.5 max-w-[240px] text-xs text-rose-700">
                              Motivo: {payment.cancellationReason}
                            </p>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-xs font-medium text-[#263547]/85">
                          {PAYMENT_METHOD_LABELS[payment.paymentMethod]}
                        </td>
                        <td
                          className={`whitespace-nowrap px-3 py-2.5 text-right text-sm font-bold tabular-nums ${
                            isCancelled
                              ? "text-[#263547]/45 line-through"
                              : "text-[#263547]"
                          }`}
                        >
                          {formatBrl(payment.amountCents)}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5">
                          {isCancelled ? (
                            <span className="inline-flex items-center rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-xs font-semibold text-rose-800">
                              Estornado
                            </span>
                          ) : (
                            <span className="inline-flex items-center rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-800">
                              Pago
                            </span>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-3.5 py-2.5 text-right">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <a
                              href={`/api/v1/finance/payments/${encodeURIComponent(payment.id)}/receipt`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex min-h-8 items-center gap-1 rounded-md border border-[#C3E7EC] bg-[#E6F6F8]/60 px-2.5 py-1 text-xs font-semibold text-[#1E7A84] transition-colors hover:border-[#9ED8DF] hover:bg-[#E6F6F8] hover:text-[#263547] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84]"
                            >
                              <span>Recibo PDF</span>
                            </a>
                            {!isCancelled && (
                              <button
                                type="button"
                                onClick={() => {
                                  openCancelModal(payment);
                                }}
                                className="inline-flex min-h-8 items-center rounded-md border border-rose-200 bg-white px-2.5 py-1 text-xs font-semibold text-rose-700 transition-colors hover:bg-rose-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
                              >
                                Estornar
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Tabela de Preços Side Column */}
        <aside className="overflow-hidden rounded-xl border border-[#C3E7EC] bg-white shadow-[0_1px_2px_rgba(38,53,71,0.04)] lg:col-span-4">
          <div className="flex items-center justify-between gap-2 border-b border-[#E6F6F8] px-4 py-3">
            <button
              type="button"
              onClick={() => {
                setIsPricesOpen((prev) => !prev);
              }}
              aria-expanded={isPricesOpen}
              className="inline-flex items-center gap-2 text-left text-sm font-bold text-[#263547] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84]"
            >
              <span>Tabela de Preços</span>
              <svg
                aria-hidden="true"
                className={`h-4 w-4 text-[#1E7A84] transition-transform ${
                  isPricesOpen ? "rotate-180" : ""
                }`}
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <polyline points="6 9 12 15 18 9" />
              </svg>
            </button>

            {isAdmin && (
              <button
                type="button"
                onClick={() => {
                  openNewPriceModal();
                }}
                className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-[#C3E7EC] bg-[#E6F6F8]/70 px-2.5 py-1 text-xs font-semibold text-[#1E7A84] transition-colors hover:border-[#9ED8DF] hover:bg-[#E6F6F8] hover:text-[#263547] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84]"
              >
                <span>+ Novo Serviço</span>
              </button>
            )}
          </div>

          {isPricesOpen && (
            <div>
              {pricesError !== null ? (
                <div className="space-y-2 px-4 py-4">
                  <p className="text-xs font-medium text-rose-800">{pricesError}</p>
                  <button
                    type="button"
                    onClick={() => {
                      void loadPrices();
                    }}
                    className="inline-flex min-h-8 items-center rounded-md border border-[#C3E7EC] px-2.5 py-1 text-xs font-semibold text-[#263547] hover:bg-[#E6F6F8]"
                  >
                    Recarregar
                  </button>
                </div>
              ) : isLoadingPrices ? (
                <div className="space-y-2 px-4 py-4">
                  {[0, 1, 2].map((index) => (
                    <div
                      key={index}
                      className="h-9 animate-pulse rounded-lg bg-[#E6F6F8]/70"
                    />
                  ))}
                </div>
              ) : visiblePrices.length === 0 ? (
                <div className="px-4 py-6 text-center">
                  <p className="text-xs font-medium text-[#263547]/75">
                    Nenhum serviço cadastrado na tabela de preços.
                  </p>
                  <p className="mt-1 text-xs text-[#263547]/60">
                    Você ainda pode lançar pagamentos informando serviço e valor
                    manualmente.
                  </p>
                </div>
              ) : (
                <ul className="divide-y divide-[#E6F6F8]">
                  {visiblePrices.map((price) => (
                    <li
                      key={price.id}
                      className={`flex items-center justify-between gap-2 px-4 py-2.5 transition-colors ${
                        price.isActive ? "hover:bg-[#F4FAFB]" : "bg-slate-50/70 opacity-70"
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-sm font-semibold text-[#263547]">
                            {price.name}
                          </span>
                          {!price.isActive && (
                            <span className="inline-flex shrink-0 rounded-full border border-slate-300 bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                              Inativo
                            </span>
                          )}
                        </div>
                        {price.specialtyName !== null && (
                          <p className="truncate text-xs text-[#263547]/65">
                            {price.specialtyName}
                          </p>
                        )}
                      </div>

                      <div className="flex shrink-0 items-center gap-2">
                        <span className="text-sm font-bold tabular-nums text-[#263547]">
                          {formatBrl(price.amountCents)}
                        </span>
                        {price.isActive && (
                          <button
                            type="button"
                            onClick={() => {
                              openCreatePaymentModal(price);
                            }}
                            title={`Registrar pagamento de ${price.name}`}
                            className="inline-flex min-h-7 items-center rounded-md border border-[#C3E7EC] bg-white px-2 py-1 text-xs font-semibold text-[#1E7A84] transition-colors hover:border-[#9ED8DF] hover:bg-[#E6F6F8] hover:text-[#263547] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84]"
                          >
                            Cobrar
                          </button>
                        )}
                        {isAdmin && (
                          <button
                            type="button"
                            onClick={() => {
                              openEditPriceModal(price);
                            }}
                            className="inline-flex min-h-7 items-center rounded-md border border-[#C3E7EC] bg-white px-2 py-1 text-xs font-semibold text-[#263547]/80 transition-colors hover:bg-[#E6F6F8] hover:text-[#263547] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84]"
                          >
                            Editar
                          </button>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </aside>
      </div>

      {/* Modal: + Registrar Pagamento */}
      {isCreateModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#263547]/50 p-4 backdrop-blur-[1px]"
          onClick={(event) => {
            if (event.target === event.currentTarget && !isSubmittingPayment) {
              setIsCreateModalOpen(false);
            }
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="registrar-pagamento-title"
            className="max-h-[92vh] w-full max-w-xl overflow-y-auto rounded-xl border border-[#C3E7EC] bg-white shadow-[0_20px_50px_rgba(38,53,71,0.22)]"
          >
            <div className="flex items-center justify-between border-b border-[#E6F6F8] px-5 py-3.5">
              <h2
                id="registrar-pagamento-title"
                className="text-base font-bold text-[#263547]"
              >
                Registrar Pagamento
              </h2>
              <button
                type="button"
                disabled={isSubmittingPayment}
                onClick={() => {
                  setIsCreateModalOpen(false);
                }}
                aria-label="Fechar janela"
                className="rounded-lg p-1.5 text-[#263547]/70 transition-colors hover:bg-[#E6F6F8] hover:text-[#263547] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84]"
              >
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
                  <line x1="18" y1="6" x2="6" y2="18" />
                  <line x1="6" y1="6" x2="18" y2="18" />
                </svg>
              </button>
            </div>

            <form
              onSubmit={(event) => {
                void handleCreatePaymentSubmit(event);
              }}
              className="space-y-4 px-5 py-4"
            >
              {/* Patient Search */}
              <div>
                <label
                  htmlFor="pagamento-paciente-busca"
                  className="block text-xs font-semibold text-[#263547]"
                >
                  Paciente
                </label>

                {selectedPatient !== null ? (
                  <div className="mt-1.5 flex items-center justify-between gap-2 rounded-lg border border-[#9ED8DF] bg-[#E6F6F8]/70 px-3 py-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-[#263547]">
                        {resolvePatientName(selectedPatient)}
                      </p>
                      <p className="text-xs tabular-nums text-[#263547]/75">
                        {formatCpf(selectedPatient.cpf) ?? "Sem CPF"} ·{" "}
                        {selectedPatient.phone}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedPatient(null);
                        setPatientQuery("");
                        setPatientResults([]);
                        window.setTimeout(() => {
                          patientInputRef.current?.focus();
                        }, 30);
                      }}
                      className="shrink-0 rounded-md border border-[#C3E7EC] bg-white px-2.5 py-1 text-xs font-semibold text-[#1E7A84] hover:bg-[#E6F6F8]"
                    >
                      Trocar
                    </button>
                  </div>
                ) : (
                  <div className="mt-1.5 space-y-1.5">
                    <input
                      ref={patientInputRef}
                      id="pagamento-paciente-busca"
                      type="text"
                      value={patientQuery}
                      onChange={(event) => {
                        setPatientQuery(event.target.value);
                      }}
                      placeholder="Buscar por nome ou CPF (mín. 2 letras)..."
                      autoComplete="off"
                      className="w-full rounded-lg border border-[#C3E7EC] bg-white px-3 py-2 text-sm text-[#263547] placeholder:text-[#263547]/45 focus:border-[#1E7A84] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84]/30"
                    />

                    {isSearchingPatients && (
                      <p className="text-xs text-[#263547]/65">Buscando pacientes...</p>
                    )}

                    {patientSearchError !== null && (
                      <p className="text-xs font-medium text-rose-700">
                        {patientSearchError}
                      </p>
                    )}

                    {!isSearchingPatients &&
                      patientQuery.trim().length >= 2 &&
                      patientResults.length === 0 &&
                      patientSearchError === null && (
                        <p className="text-xs text-[#263547]/65">
                          Nenhum paciente encontrado para &ldquo;{patientQuery.trim()}&rdquo;.
                        </p>
                      )}

                    {patientResults.length > 0 && (
                      <ul className="max-h-44 divide-y divide-[#E6F6F8] overflow-y-auto rounded-lg border border-[#C3E7EC] bg-white">
                        {patientResults.map((patient) => (
                          <li key={patient.id}>
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedPatient(patient);
                                setPatientResults([]);
                                setCreateError(null);
                              }}
                              className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm transition-colors hover:bg-[#E6F6F8]/75 focus:bg-[#E6F6F8] focus:outline-none"
                            >
                              <span className="truncate font-semibold text-[#263547]">
                                {resolvePatientName(patient)}
                              </span>
                              <span className="shrink-0 text-xs tabular-nums text-[#263547]/70">
                                {formatCpf(patient.cpf) ?? patient.phone}
                              </span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </div>

              {/* Quick Service Picker from Tabela de Preços */}
              {activePrices.length > 0 && (
                <div>
                  <span className="block text-xs font-semibold text-[#263547]">
                    Seleção rápida (Tabela de Preços)
                  </span>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {activePrices.map((price) => {
                      const isPicked =
                        serviceName.trim() === price.name &&
                        amountInput.trim() === formatBrlInput(price.amountCents);
                      return (
                        <button
                          key={price.id}
                          type="button"
                          onClick={() => {
                            handleSelectQuickPrice(price);
                          }}
                          className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84] ${
                            isPicked
                              ? "border-[#263547] bg-[#263547] text-white"
                              : "border-[#C3E7EC] bg-[#F4FAFB] text-[#263547] hover:border-[#9ED8DF] hover:bg-[#E6F6F8]"
                          }`}
                        >
                          <span>{price.name}</span>
                          <span
                            className={`tabular-nums ${
                              isPicked ? "text-[#9ED8DF]" : "text-[#1E7A84]"
                            }`}
                          >
                            {formatBrl(price.amountCents)}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Service Name & Amount */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <label
                    htmlFor="pagamento-servico"
                    className="block text-xs font-semibold text-[#263547]"
                  >
                    Serviço / Procedimento
                  </label>
                  <input
                    id="pagamento-servico"
                    type="text"
                    required
                    value={serviceName}
                    onChange={(event) => {
                      setServiceName(event.target.value);
                    }}
                    placeholder="Ex.: Consulta Clínica Geral"
                    className="mt-1.5 w-full rounded-lg border border-[#C3E7EC] bg-white px-3 py-2 text-sm text-[#263547] placeholder:text-[#263547]/45 focus:border-[#1E7A84] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84]/30"
                  />
                </div>

                <div>
                  <label
                    htmlFor="pagamento-valor"
                    className="block text-xs font-semibold text-[#263547]"
                  >
                    Valor (R$)
                  </label>
                  <div className="relative mt-1.5">
                    <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-sm font-semibold text-[#263547]/60">
                      R$
                    </span>
                    <input
                      id="pagamento-valor"
                      type="text"
                      inputMode="decimal"
                      required
                      value={amountInput}
                      onChange={(event) => {
                        setAmountInput(event.target.value);
                      }}
                      placeholder="150,00"
                      className="w-full rounded-lg border border-[#C3E7EC] bg-white py-2 pl-9 pr-3 text-right text-sm font-semibold tabular-nums text-[#263547] placeholder:text-[#263547]/45 focus:border-[#1E7A84] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84]/30"
                    />
                  </div>
                </div>
              </div>

              {/* Payment Method Pills */}
              <div>
                <span className="block text-xs font-semibold text-[#263547]">
                  Forma de Pagamento
                </span>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {PAYMENT_METHOD_OPTIONS.map((option) => {
                    const isSelected = paymentMethod === option.value;
                    return (
                      <button
                        key={option.value}
                        type="button"
                        onClick={() => {
                          setPaymentMethod(option.value);
                        }}
                        aria-pressed={isSelected}
                        className={`inline-flex min-h-9 items-center rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84] ${
                          isSelected
                            ? "border-[#263547] bg-[#263547] text-white"
                            : "border-[#C3E7EC] bg-white text-[#263547] hover:border-[#9ED8DF] hover:bg-[#E6F6F8]"
                        }`}
                      >
                        {option.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Optional Notes */}
              <div>
                <label
                  htmlFor="pagamento-observacoes"
                  className="block text-xs font-semibold text-[#263547]"
                >
                  Observações (opcional)
                </label>
                <textarea
                  id="pagamento-observacoes"
                  rows={2}
                  value={notes}
                  onChange={(event) => {
                    setNotes(event.target.value);
                  }}
                  placeholder="Ex.: Retorno com desconto, comprovante conferido..."
                  className="mt-1.5 w-full rounded-lg border border-[#C3E7EC] bg-white px-3 py-2 text-sm text-[#263547] placeholder:text-[#263547]/45 focus:border-[#1E7A84] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84]/30"
                />
              </div>

              {createError !== null && (
                <p role="alert" className="text-xs font-semibold text-rose-700">
                  {createError}
                </p>
              )}

              <div className="flex items-center justify-end gap-2 border-t border-[#E6F6F8] pt-3.5">
                <button
                  type="button"
                  disabled={isSubmittingPayment}
                  onClick={() => {
                    setIsCreateModalOpen(false);
                  }}
                  className="inline-flex min-h-9 items-center rounded-lg border border-[#C3E7EC] bg-white px-3.5 py-1.5 text-sm font-semibold text-[#263547] hover:bg-[#E6F6F8] disabled:opacity-60"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingPayment}
                  className="inline-flex min-h-9 items-center rounded-lg bg-[#263547] px-4 py-1.5 text-sm font-semibold text-white transition-colors hover:bg-[#1B2735] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84] disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {isSubmittingPayment ? "Registrando..." : "Confirmar Pagamento"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Estornar / Cancelar Pagamento */}
      {cancellingPayment !== null && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#263547]/50 p-4 backdrop-blur-[1px]"
          onClick={(event) => {
            if (event.target === event.currentTarget && !isSubmittingCancel) {
              setCancellingPayment(null);
            }
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="cancelar-pagamento-title"
            className="w-full max-w-md rounded-xl border border-[#C3E7EC] bg-white shadow-[0_20px_50px_rgba(38,53,71,0.22)]"
          >
            <div className="flex items-center justify-between border-b border-[#E6F6F8] px-5 py-3.5">
              <h2
                id="cancelar-pagamento-title"
                className="text-base font-bold text-[#263547]"
              >
                Estornar / Cancelar Pagamento
              </h2>
              <button
                type="button"
                disabled={isSubmittingCancel}
                onClick={() => {
                  setCancellingPayment(null);
                }}
                aria-label="Fechar janela"
                className="rounded-lg p-1.5 text-[#263547]/70 transition-colors hover:bg-[#E6F6F8] hover:text-[#263547]"
              >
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
                  <line x1="18" y1="6" x2="6" y2="18" />
                  <line x1="6" y1="6" x2="18" y2="18" />
                </svg>
              </button>
            </div>

            <form
              onSubmit={(event) => {
                void handleCancelPaymentSubmit(event);
              }}
              className="space-y-4 px-5 py-4"
            >
              <div className="rounded-lg border border-rose-200 bg-rose-50/70 px-3.5 py-2.5 text-xs text-[#263547]">
                <div className="flex items-center justify-between font-semibold">
                  <span className="font-mono tabular-nums">
                    {cancellingPayment.receiptNumber}
                  </span>
                  <span className="tabular-nums">
                    {formatBrl(cancellingPayment.amountCents)}
                  </span>
                </div>
                <p className="mt-1 text-[#263547]/80">
                  {cancellingPayment.patientDisplayName} — {cancellingPayment.serviceName}
                </p>
              </div>

              <div>
                <label
                  htmlFor="cancelar-motivo"
                  className="block text-xs font-semibold text-[#263547]"
                >
                  Motivo do estorno / cancelamento
                </label>
                <textarea
                  id="cancelar-motivo"
                  rows={3}
                  required
                  value={cancelReason}
                  onChange={(event) => {
                    setCancelReason(event.target.value);
                  }}
                  placeholder="Informe o motivo do estorno (ex.: lançamento em duplicidade, desistência do paciente)..."
                  className="mt-1.5 w-full rounded-lg border border-[#C3E7EC] bg-white px-3 py-2 text-sm text-[#263547] placeholder:text-[#263547]/45 focus:border-[#1E7A84] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84]/30"
                />
              </div>

              {cancelError !== null && (
                <p role="alert" className="text-xs font-semibold text-rose-700">
                  {cancelError}
                </p>
              )}

              <div className="flex items-center justify-end gap-2 border-t border-[#E6F6F8] pt-3.5">
                <button
                  type="button"
                  disabled={isSubmittingCancel}
                  onClick={() => {
                    setCancellingPayment(null);
                  }}
                  className="inline-flex min-h-9 items-center rounded-lg border border-[#C3E7EC] bg-white px-3.5 py-1.5 text-sm font-semibold text-[#263547] hover:bg-[#E6F6F8] disabled:opacity-60"
                >
                  Voltar
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingCancel}
                  className="inline-flex min-h-9 items-center rounded-lg bg-rose-700 px-4 py-1.5 text-sm font-semibold text-white transition-colors hover:bg-rose-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {isSubmittingCancel ? "Estornando..." : "Confirmar Estorno"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Admin Tabela de Preços Create/Edit */}
      {isAdmin && isPriceModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#263547]/50 p-4 backdrop-blur-[1px]"
          onClick={(event) => {
            if (event.target === event.currentTarget && !isSubmittingPrice) {
              setIsPriceModalOpen(false);
            }
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="tabela-preco-modal-title"
            className="w-full max-w-md rounded-xl border border-[#C3E7EC] bg-white shadow-[0_20px_50px_rgba(38,53,71,0.22)]"
          >
            <div className="flex items-center justify-between border-b border-[#E6F6F8] px-5 py-3.5">
              <h2
                id="tabela-preco-modal-title"
                className="text-base font-bold text-[#263547]"
              >
                {editingPriceId !== null ? "Editar Serviço" : "Novo Serviço"}
              </h2>
              <button
                type="button"
                disabled={isSubmittingPrice}
                onClick={() => {
                  setIsPriceModalOpen(false);
                }}
                aria-label="Fechar janela"
                className="rounded-lg p-1.5 text-[#263547]/70 transition-colors hover:bg-[#E6F6F8] hover:text-[#263547]"
              >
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
                  <line x1="18" y1="6" x2="6" y2="18" />
                  <line x1="6" y1="6" x2="18" y2="18" />
                </svg>
              </button>
            </div>

            <form
              onSubmit={(event) => {
                void handleSavePriceSubmit(event);
              }}
              className="space-y-4 px-5 py-4"
            >
              <div>
                <label
                  htmlFor="preco-nome"
                  className="block text-xs font-semibold text-[#263547]"
                >
                  Nome do Serviço
                </label>
                <input
                  id="preco-nome"
                  type="text"
                  required
                  value={priceNameInput}
                  onChange={(event) => {
                    setPriceNameInput(event.target.value);
                  }}
                  placeholder="Ex.: Ultrassonografia Obstétrica"
                  className="mt-1.5 w-full rounded-lg border border-[#C3E7EC] bg-white px-3 py-2 text-sm text-[#263547] placeholder:text-[#263547]/45 focus:border-[#1E7A84] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84]/30"
                />
              </div>

              <div>
                <label
                  htmlFor="preco-valor"
                  className="block text-xs font-semibold text-[#263547]"
                >
                  Valor Padrão (R$)
                </label>
                <div className="relative mt-1.5">
                  <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-sm font-semibold text-[#263547]/60">
                    R$
                  </span>
                  <input
                    id="preco-valor"
                    type="text"
                    inputMode="decimal"
                    required
                    value={priceAmountInput}
                    onChange={(event) => {
                      setPriceAmountInput(event.target.value);
                    }}
                    placeholder="180,00"
                    className="w-full rounded-lg border border-[#C3E7EC] bg-white py-2 pl-9 pr-3 text-right text-sm font-semibold tabular-nums text-[#263547] placeholder:text-[#263547]/45 focus:border-[#1E7A84] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84]/30"
                  />
                </div>
              </div>

              {editingPriceId !== null && (
                <label className="flex items-center gap-2 text-sm font-medium text-[#263547]">
                  <input
                    type="checkbox"
                    checked={priceIsActive}
                    onChange={(event) => {
                      setPriceIsActive(event.target.checked);
                    }}
                    className="h-4 w-4 rounded border-[#C3E7EC] text-[#1E7A84] focus:ring-[#1E7A84]"
                  />
                  <span>Serviço ativo para seleção rápida no caixa</span>
                </label>
              )}

              {priceFormError !== null && (
                <p role="alert" className="text-xs font-semibold text-rose-700">
                  {priceFormError}
                </p>
              )}

              <div className="flex items-center justify-end gap-2 border-t border-[#E6F6F8] pt-3.5">
                <button
                  type="button"
                  disabled={isSubmittingPrice}
                  onClick={() => {
                    setIsPriceModalOpen(false);
                  }}
                  className="inline-flex min-h-9 items-center rounded-lg border border-[#C3E7EC] bg-white px-3.5 py-1.5 text-sm font-semibold text-[#263547] hover:bg-[#E6F6F8] disabled:opacity-60"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingPrice}
                  className="inline-flex min-h-9 items-center rounded-lg bg-[#263547] px-4 py-1.5 text-sm font-semibold text-white transition-colors hover:bg-[#1B2735] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84] disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {isSubmittingPrice ? "Salvando..." : "Salvar Serviço"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
