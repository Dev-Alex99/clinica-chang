"use client";

import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { apiFetch } from "@/lib/client/api-fetch";
import { catalogSpecialtiesResponseSchema, UNEXPECTED_RESPONSE_MESSAGE } from "./api-schemas";
import type { CatalogSpecialtyOption } from "./api-schemas";
import { HEADER_ACTION_CLASS } from "./encounter-actions";
import { extractApiErrorMessage } from "./types";

type ReferralPopoverMode = "INTERNAL_REFERRAL" | "RETURN_SUGGESTION";

const RETURN_DAY_PRESETS: readonly number[] = [15, 30, 60];


interface ScheduleReturnButtonProps {
  readonly onClick: () => void;
}

/** One click to the quick-schedule dialog, 30 days ahead in the encounter's specialty. */
export function ScheduleReturnButton({ onClick }: ScheduleReturnButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`${HEADER_ACTION_CLASS} border border-[#1E7A84] bg-[#E6F6F8] text-[#1E7A84] hover:bg-[#D5EFF3] hover:text-[#263547]`}
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.75}
        strokeLinecap="round"
        strokeLinejoin="round"
        className="h-3.5 w-3.5 shrink-0"
      >
        <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
        <line x1="16" y1="2" x2="16" y2="6" />
        <line x1="8" y1="2" x2="8" y2="6" />
        <line x1="3" y1="10" x2="21" y2="10" />
      </svg>
      <span>Agendar Retorno</span>
    </button>
  );
}

interface ReferralPopoverProps {
  readonly patientId: string;
  readonly encounterId: string;
  /** The encounter's specialty: the default target of a return. */
  readonly specialtyId: string;
  /** Opens the quick-schedule dialog `days` ahead in `specialtyId`. */
  readonly onScheduleReturn: (days: number, specialtyId: string) => void;
  /** The pt-BR confirmation once reception was notified. */
  readonly onSent: (message: string) => void;
}

/** Notifies reception of a same-day internal referral or a suggested return. */
export function ReferralPopover({
  patientId,
  encounterId,
  specialtyId,
  onScheduleReturn,
  onSent,
}: ReferralPopoverProps) {
  const [showReferralPopover, setShowReferralPopover] = useState(false);
  const [referralMode, setReferralMode] = useState<ReferralPopoverMode>("INTERNAL_REFERRAL");
  const [catalogSpecialties, setCatalogSpecialties] = useState<readonly CatalogSpecialtyOption[]>(
    [],
  );
  const [isLoadingCatalog, setIsLoadingCatalog] = useState(false);
  const [referralTargetSpecialtyId, setReferralTargetSpecialtyId] = useState("");
  const [returnDaysInput, setReturnDaysInput] = useState("30");
  const [referralNotes, setReferralNotes] = useState("");
  const [isSubmittingReferral, setIsSubmittingReferral] = useState(false);
  const [referralError, setReferralError] = useState<string | null>(null);
  const referralPopoverRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);

  /** Closes the popover and gives focus back to the button that opened it. */
  function close(): void {
    setShowReferralPopover(false);
    triggerRef.current?.focus();
  }

  function scheduleReturn(days: number, targetSpecialtyId: string): void {
    setShowReferralPopover(false);
    onScheduleReturn(days, targetSpecialtyId);
  }

  useEffect(() => {
    if (!showReferralPopover) {
      return;
    }

    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key === "Escape") {
        setShowReferralPopover(false);
        triggerRef.current?.focus();
      }
    }

    function handleClickOutside(event: MouseEvent): void {
      const target = event.target;
      if (
        referralPopoverRef.current !== null &&
        target instanceof Node &&
        !referralPopoverRef.current.contains(target)
      ) {
        setShowReferralPopover(false);
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("mousedown", handleClickOutside);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [showReferralPopover]);

  useEffect(() => {
    if (!showReferralPopover || catalogSpecialties.length > 0) {
      return;
    }

    let cancelled = false;
    async function loadCatalogSpecialties(): Promise<void> {
      setIsLoadingCatalog(true);
      try {
        const response = await apiFetch("/api/v1/clinic/catalog", {
          method: "GET",
          credentials: "same-origin",
          cache: "no-store",
        });
        if (!response.ok || cancelled) {
          return;
        }
        const json: unknown = await response.json().catch(() => null);
        if (cancelled) {
          return;
        }
        const parsed = catalogSpecialtiesResponseSchema.safeParse(json);
        if (!parsed.success) {
          setReferralError(UNEXPECTED_RESPONSE_MESSAGE);
          return;
        }
        setCatalogSpecialties(parsed.data.data.specialties);
      } catch {
        // Non-blocking catalog load
      } finally {
        if (!cancelled) {
          setIsLoadingCatalog(false);
        }
      }
    }

    void loadCatalogSpecialties();
    return () => {
      cancelled = true;
    };
  }, [showReferralPopover, catalogSpecialties.length]);

  async function handleSubmitReferral(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setReferralError(null);

    if (referralMode === "INTERNAL_REFERRAL" && referralTargetSpecialtyId.trim().length === 0) {
      setReferralError("Selecione a especialidade de destino para o encaminhamento.");
      return;
    }

    let parsedSuggestedDays: number | null = null;
    if (referralMode === "RETURN_SUGGESTION") {
      const parsed = Number.parseInt(returnDaysInput.trim(), 10);
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 3650) {
        setReferralError("Informe um prazo de retorno válido entre 1 e 3650 dias.");
        return;
      }
      parsedSuggestedDays = parsed;
    }

    setIsSubmittingReferral(true);
    try {
      const targetSpecialtyId =
        referralMode === "INTERNAL_REFERRAL"
          ? referralTargetSpecialtyId
          : referralTargetSpecialtyId.trim().length > 0
            ? referralTargetSpecialtyId
            : specialtyId;

      const response = await apiFetch("/api/v1/referrals", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          patientId,
          sourceEncounterId: encounterId,
          kind: referralMode,
          urgency: referralMode === "INTERNAL_REFERRAL" ? "SAME_DAY" : "SCHEDULED",
          targetSpecialtyId,
          suggestedDays: parsedSuggestedDays,
          notes: referralNotes.trim().length > 0 ? referralNotes.trim() : null,
        }),
      });

      const json: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setReferralError(
          extractApiErrorMessage(json, "Não foi possível enviar a solicitação para a recepção."),
        );
        return;
      }

      setShowReferralPopover(false);
      setReferralNotes("");
      setReferralError(null);
      onSent(
        referralMode === "INTERNAL_REFERRAL"
          ? "Encaminhamento interno para hoje enviado à recepção."
          : `Sugestão de retorno em ${parsedSuggestedDays ?? 30} dias enviada à recepção.`,
      );
    } catch {
      setReferralError("Erro de comunicação ao notificar a recepção.");
    } finally {
      setIsSubmittingReferral(false);
    }
  }

  return (
    <div ref={referralPopoverRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        aria-expanded={showReferralPopover}
        aria-haspopup="dialog"
        onClick={() => {
          setReferralError(null);
          setShowReferralPopover((prev) => !prev);
        }}
        className={`${HEADER_ACTION_CLASS} border border-[#9ED8DF] bg-[#F4FAFB] text-[#1E7A84] hover:bg-[#E6F6F8] hover:text-[#263547]`}
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.75}
          strokeLinecap="round"
          strokeLinejoin="round"
          className="h-3.5 w-3.5 shrink-0"
        >
          <path d="M5 12h14" />
          <path d="m13 5 7 7-7 7" />
        </svg>
        <span>Encaminhar / Retorno</span>
      </button>

      {showReferralPopover && (
        <div
          role="dialog"
          aria-label="Encaminhamento interno ou sugestão de retorno"
          className="absolute right-0 top-full z-40 mt-2 w-80 rounded-2xl border border-[#C3E7EC] bg-white p-3.5 shadow-lg sm:w-96"
        >
          <div className="mb-2.5 flex items-center justify-between gap-2">
            <h3 className="text-xs font-bold text-[#263547]">
              Notificar Recepção
            </h3>
            <button
              type="button"
              onClick={close}
              className="rounded px-1.5 py-0.5 text-xs font-semibold text-[#263547]/65 hover:bg-[#F4FAFB] hover:text-[#263547]"
            >
              Fechar
            </button>
          </div>

          <div
            role="tablist"
            aria-label="Tipo de solicitação"
            className="mb-3 grid grid-cols-2 gap-1 rounded-xl border border-[#C3E7EC] bg-[#F4FAFB] p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={referralMode === "INTERNAL_REFERRAL"}
              onClick={() => {
                setReferralMode("INTERNAL_REFERRAL");
                setReferralError(null);
              }}
              className={`rounded-lg px-2 py-1.5 text-[11px] font-semibold transition-colors ${
                referralMode === "INTERNAL_REFERRAL"
                  ? "bg-[#263547] text-white shadow-2xs"
                  : "text-[#263547] hover:bg-[#E6F6F8]"
              }`}
            >
              Encaminhar Hoje
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={referralMode === "RETURN_SUGGESTION"}
              onClick={() => {
                setReferralMode("RETURN_SUGGESTION");
                setReferralError(null);
              }}
              className={`rounded-lg px-2 py-1.5 text-[11px] font-semibold transition-colors ${
                referralMode === "RETURN_SUGGESTION"
                  ? "bg-[#263547] text-white shadow-2xs"
                  : "text-[#263547] hover:bg-[#E6F6F8]"
              }`}
            >
              Sugerir Retorno
            </button>
          </div>

          {referralError !== null && (
            <div
              role="alert"
              className="mb-2.5 rounded-lg border border-red-300 bg-red-50 px-2.5 py-1.5 text-[11px] font-medium text-red-800"
            >
              {referralError}
            </div>
          )}

          <form
            onSubmit={(event) => {
              void handleSubmitReferral(event);
            }}
            className="space-y-2.5"
          >
            {referralMode === "INTERNAL_REFERRAL" ? (
              <div>
                <label
                  htmlFor="referral-target-specialty"
                  className="mb-1 block text-[11px] font-semibold text-[#263547]"
                >
                  Especialidade de destino *
                </label>
                <select
                  id="referral-target-specialty"
                  required
                  disabled={isLoadingCatalog}
                  value={referralTargetSpecialtyId}
                  onChange={(event) => {
                    setReferralTargetSpecialtyId(event.target.value);
                  }}
                  className="w-full rounded-lg border border-[#C3E7EC] bg-white px-2.5 py-1.5 text-xs text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]"
                >
                  <option value="">
                    {isLoadingCatalog
                      ? "Carregando especialidades..."
                      : "Selecione a especialidade..."}
                  </option>
                  {catalogSpecialties.map((spec) => (
                    <option key={spec.id} value={spec.id}>
                      {spec.namePt}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div className="space-y-2">
                <div>
                  <span className="mb-1 block text-[11px] font-semibold text-[#263547]">
                    Prazo sugerido de retorno *
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {RETURN_DAY_PRESETS.map((days) => {
                      const isSelected = returnDaysInput === String(days);
                      return (
                        <button
                          key={days}
                          type="button"
                          onClick={() => {
                            setReturnDaysInput(String(days));
                          }}
                          className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold tabular-nums transition-colors ${
                            isSelected
                              ? "border-[#1E7A84] bg-[#E6F6F8] text-[#1E7A84]"
                              : "border-[#C3E7EC] bg-white text-[#263547] hover:bg-[#F4FAFB]"
                          }`}
                        >
                          {days} dias
                        </button>
                      );
                    })}
                    <div className="flex items-center gap-1">
                      <input
                        id="return-custom-days"
                        aria-label="Dias personalizados para retorno"
                        type="number"
                        min={1}
                        max={3650}
                        value={returnDaysInput}
                        onChange={(event) => {
                          setReturnDaysInput(event.target.value);
                        }}
                        className="w-16 rounded-lg border border-[#C3E7EC] bg-white px-2 py-1 text-xs tabular-nums text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]"
                      />
                      <span className="text-[11px] text-[#263547]/75">dias</span>
                    </div>
                  </div>
                </div>

                {catalogSpecialties.length > 0 && (
                  <div>
                    <label
                      htmlFor="return-target-specialty"
                      className="mb-1 block text-[11px] font-semibold text-[#263547]"
                    >
                      Especialidade do retorno
                    </label>
                    <select
                      id="return-target-specialty"
                      value={referralTargetSpecialtyId || specialtyId}
                      onChange={(event) => {
                        setReferralTargetSpecialtyId(event.target.value);
                      }}
                      className="w-full rounded-lg border border-[#C3E7EC] bg-white px-2.5 py-1.5 text-xs text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]"
                    >
                      {catalogSpecialties.map((spec) => (
                        <option key={spec.id} value={spec.id}>
                          {spec.namePt}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
            )}

            <div>
              <label
                htmlFor="referral-notes"
                className="mb-1 block text-[11px] font-semibold text-[#263547]"
              >
                Observação para a recepção
              </label>
              <textarea
                id="referral-notes"
                rows={2}
                maxLength={2000}
                value={referralNotes}
                onChange={(event) => {
                  setReferralNotes(event.target.value);
                }}
                placeholder={
                  referralMode === "INTERNAL_REFERRAL"
                    ? "Ex.: Realizar USG de abdome hoje após consulta..."
                    : "Ex.: Retornar com resultados dos exames laboratoriais..."
                }
                className="w-full rounded-lg border border-[#C3E7EC] bg-white px-2.5 py-1.5 text-xs text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]"
              />
            </div>

            {referralMode === "RETURN_SUGGESTION" ? (
              <div className="space-y-1.5">
                <button
                  type="button"
                  onClick={() => {
                    const parsed = Number.parseInt(returnDaysInput.trim(), 10);
                    const days =
                      Number.isInteger(parsed) && parsed >= 1 && parsed <= 3650
                        ? parsed
                        : 30;
                    scheduleReturn(
                      days,
                      referralTargetSpecialtyId.trim().length > 0
                        ? referralTargetSpecialtyId
                        : specialtyId,
                    );
                  }}
                  className="w-full rounded-xl bg-[#1E7A84] px-3 py-2 text-xs font-semibold text-white shadow-2xs transition-colors hover:bg-[#17626A]"
                >
                  Ver Disponibilidade e Agendar
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingReferral}
                  className="w-full rounded-xl border border-[#C3E7EC] bg-[#F4FAFB] px-3 py-1.5 text-xs font-semibold text-[#263547] transition-colors hover:bg-[#E6F6F8] disabled:opacity-60"
                >
                  {isSubmittingReferral
                    ? "Avisando recepção..."
                    : "Avisar Recepção"}
                </button>
              </div>
            ) : (
              <button
                type="submit"
                disabled={isSubmittingReferral}
                className="w-full rounded-xl bg-[#1E7A84] px-3 py-2 text-xs font-semibold text-white shadow-2xs transition-colors hover:bg-[#17626A] disabled:opacity-60"
              >
                {isSubmittingReferral
                  ? "Enviando à recepção..."
                  : "Enviar Encaminhamento à Recepção"}
              </button>
            )}
          </form>
        </div>
      )}
    </div>
  );
}
