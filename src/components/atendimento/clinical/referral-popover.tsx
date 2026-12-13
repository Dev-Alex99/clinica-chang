"use client";

import { useEffect, useRef, useState } from "react";
import { apiFetch } from "@/lib/client/api-fetch";
import { catalogSpecialtiesResponseSchema, UNEXPECTED_RESPONSE_MESSAGE } from "./api-schemas";
import type { CatalogSpecialtyOption } from "./api-schemas";
import { Button } from "@/components/ui/button";
import { Form } from "@/components/ui/form";
import { CalendarIcon, ChevronRightIcon } from "@/components/ui/icons";
import { Tabs } from "@/components/ui/tabs";
import { extractApiErrorMessage } from "./types";
import { RequiredMark } from "@/components/ui/field";

type ReferralPopoverMode = "INTERNAL_REFERRAL" | "RETURN_SUGGESTION";

const REFERRAL_MODES: readonly ReferralPopoverMode[] = ["INTERNAL_REFERRAL", "RETURN_SUGGESTION"];

const REFERRAL_MODE_LABELS: Readonly<Record<ReferralPopoverMode, string>> = {
  INTERNAL_REFERRAL: "Encaminhar hoje",
  RETURN_SUGGESTION: "Sugerir retorno",
};

const RETURN_DAY_PRESETS: readonly number[] = [15, 30, 60];

interface ScheduleReturnButtonProps {
  readonly onClick: () => void;
}

/** One click to the quick-schedule dialog, 30 days ahead in the encounter's specialty. */
export function ScheduleReturnButton({ onClick }: ScheduleReturnButtonProps) {
  return (
    <Button size="sm" variant="secondary" icon={<CalendarIcon />} onClick={onClick}>
      Agendar retorno
    </Button>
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

  /** The "Encaminhar" button, the first control of the popover's wrapper. */
  function focusTrigger(): void {
    referralPopoverRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
  }

  /** Closes the popover and gives focus back to the button that opened it. */
  function close(): void {
    setShowReferralPopover(false);
    focusTrigger();
  }

  function scheduleReturn(days: number, targetSpecialtyId: string): void {
    setShowReferralPopover(false);
    onScheduleReturn(days, targetSpecialtyId);
  }

  useEffect(() => {
    if (!showReferralPopover) {
      return;
    }
    // Opening moves the focus to the popover's first control, the selected tab (QA F20).
    referralPopoverRef.current
      ?.querySelector<HTMLElement>('[role="dialog"] [role="tab"][aria-selected="true"]')
      ?.focus();

    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key === "Escape") {
        setShowReferralPopover(false);
        referralPopoverRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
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

  async function handleSubmitReferral(): Promise<void> {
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
      <Button
        size="sm"
        variant="secondary"
        icon={<ChevronRightIcon />}
        aria-expanded={showReferralPopover}
        aria-haspopup="dialog"
        onClick={() => {
          setReferralError(null);
          setShowReferralPopover((prev) => !prev);
        }}
      >
        Encaminhar
      </Button>

      {showReferralPopover && (
        <div
          role="dialog"
          aria-label="Encaminhamento interno ou sugestão de retorno"
          className="absolute right-0 top-full z-40 mt-2 w-80 rounded-lg border border-neutral-200 bg-white p-3.5 shadow-lg sm:w-96"
        >
          <div className="mb-2.5 flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-neutral-900">Notificar recepção</h3>
            <button
              type="button"
              onClick={close}
              className="rounded-md px-1.5 py-0.5 text-xs font-semibold text-neutral-900/65 hover:bg-neutral-50 hover:text-neutral-900"
            >
              Fechar
            </button>
          </div>

          <Tabs
            label="Tipo de solicitação"
            selectedId={referralMode}
            onSelect={(id) => {
              const next = REFERRAL_MODES.find((mode) => mode === id);
              if (next !== undefined) {
                setReferralMode(next);
                setReferralError(null);
              }
            }}
            tabs={REFERRAL_MODES.map((mode) => ({
              id: mode,
              label: REFERRAL_MODE_LABELS[mode],
              content: (
                <>
                  {referralError !== null && (
                    <div
                      role="alert"
                      className="mb-2.5 rounded-lg border border-danger-300 bg-danger-50 px-2.5 py-1.5 text-xs font-medium text-danger-800"
                    >
                      {referralError}
                    </div>
                  )}

                  <Form onSubmit={handleSubmitReferral} className="space-y-2.5">
                    {referralMode === "INTERNAL_REFERRAL" ? (
                      <div>
                        <label
                          htmlFor="referral-target-specialty"
                          className="mb-1 block text-sm font-medium text-neutral-800"
                        >
                          Especialidade de destino
                          <RequiredMark />
                        </label>
                        <select
                          id="referral-target-specialty"
                          required
                          disabled={isLoadingCatalog}
                          value={referralTargetSpecialtyId}
                          onChange={(event) => {
                            setReferralTargetSpecialtyId(event.target.value);
                          }}
                          className="w-full rounded-lg border border-neutral-200 bg-white px-2.5 py-1.5 text-xs text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-accent"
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
                          <span className="mb-1 block text-sm font-medium text-neutral-800">
                            Prazo sugerido de retorno
                            <RequiredMark />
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
                                  className={`rounded-lg border px-2.5 py-1 text-xs font-semibold tabular-nums transition-colors ${
                                    isSelected
                                      ? "border-primary-600 bg-primary-50 text-primary-700"
                                      : "border-neutral-200 bg-white text-neutral-900 hover:bg-neutral-50"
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
                                className="w-16 rounded-lg border border-neutral-200 bg-white px-2 py-1 text-xs tabular-nums text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-accent"
                              />
                              <span className="text-xs text-neutral-900/75">dias</span>
                            </div>
                          </div>
                        </div>

                        {catalogSpecialties.length > 0 && (
                          <div>
                            <label
                              htmlFor="return-target-specialty"
                              className="mb-1 block text-sm font-medium text-neutral-800"
                            >
                              Especialidade do retorno
                            </label>
                            <select
                              id="return-target-specialty"
                              value={referralTargetSpecialtyId || specialtyId}
                              onChange={(event) => {
                                setReferralTargetSpecialtyId(event.target.value);
                              }}
                              className="w-full rounded-lg border border-neutral-200 bg-white px-2.5 py-1.5 text-xs text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-accent"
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
                        className="mb-1 block text-sm font-medium text-neutral-800"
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
                        className="w-full rounded-lg border border-neutral-200 bg-white px-2.5 py-1.5 text-xs text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-accent"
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
                          className="w-full rounded-md bg-primary-600 px-3 py-2 text-xs font-semibold text-white shadow-2xs transition-colors hover:bg-primary-700"
                        >
                          Ver disponibilidade e agendar
                        </button>
                        <button
                          type="submit"
                          disabled={isSubmittingReferral}
                          className="w-full rounded-md border border-neutral-200 bg-neutral-50 px-3 py-1.5 text-xs font-semibold text-neutral-900 transition-colors hover:bg-primary-50 disabled:opacity-60"
                        >
                          {isSubmittingReferral ? "Avisando recepção..." : "Avisar recepção"}
                        </button>
                      </div>
                    ) : (
                      <button
                        type="submit"
                        disabled={isSubmittingReferral}
                        className="w-full rounded-md bg-primary-600 px-3 py-2 text-xs font-semibold text-white shadow-2xs transition-colors hover:bg-primary-700 disabled:opacity-60"
                      >
                        {isSubmittingReferral
                          ? "Enviando à recepção..."
                          : "Enviar encaminhamento à recepção"}
                      </button>
                    )}
                  </Form>
                </>
              ),
            }))}
          />
        </div>
      )}
    </div>
  );
}
