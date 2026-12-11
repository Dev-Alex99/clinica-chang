"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { FormEvent, MouseEvent, PointerEvent } from "react";
import { apiFetch } from "@/lib/client/api-fetch";

export interface TvPairingModalProps {
  readonly isOpen: boolean;
  readonly onClose: () => void;
}

interface TvDeviceItem {
  readonly id: string;
  readonly label: string;
  readonly status: "PENDING" | "PAIRED" | "REVOKED";
  readonly pairedByUserId: string | null;
  readonly pairedAt: string | null;
  readonly lastSeenAt: string | null;
  readonly revokedAt: string | null;
  readonly createdAt: string;
}

interface ApiErrorPayload {
  readonly error?: {
    readonly code?: string;
    readonly message?: string;
  };
}

interface TvDevicesListResponse {
  readonly data?: readonly TvDeviceItem[];
}

interface TvDeviceSingleResponse {
  readonly data?: TvDeviceItem;
}

const DEFAULT_TV_LABEL = "TV Sala de Espera";
const PAIRING_CODE_LENGTH = 6;

const BAHIA_DATE_TIME_FORMATTER = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Bahia",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

function formatBahiaDateTime(isoValue: string | null): string | null {
  if (isoValue === null) {
    return null;
  }
  const parsed = new Date(isoValue);
  if (Number.isNaN(parsed.getTime())) {
    return null;
  }
  return BAHIA_DATE_TIME_FORMATTER.format(parsed);
}

function formatCodeInput(rawValue: string): string {
  const cleaned = rawValue
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, PAIRING_CODE_LENGTH);

  if (cleaned.length > 3) {
    return `${cleaned.slice(0, 3)}-${cleaned.slice(3)}`;
  }

  return cleaned;
}

function extractNormalizedCode(formattedCode: string): string {
  return formattedCode.replace(/[^A-Z0-9]/g, "");
}

function extractApiErrorMessage(payload: unknown, fallback: string): string {
  if (typeof payload !== "object" || payload === null) {
    return fallback;
  }
  const maybeError = (payload as ApiErrorPayload).error;
  if (
    typeof maybeError === "object" &&
    maybeError !== null &&
    typeof maybeError.message === "string" &&
    maybeError.message.trim().length > 0
  ) {
    return maybeError.message.trim();
  }
  return fallback;
}

function isBackdropPointerEvent(
  event: PointerEvent<HTMLDialogElement> | MouseEvent<HTMLDialogElement>,
  dialog: HTMLDialogElement,
): boolean {
  if (event.target !== dialog) {
    return false;
  }
  const rect = dialog.getBoundingClientRect();
  return (
    event.clientX < rect.left ||
    event.clientX > rect.right ||
    event.clientY < rect.top ||
    event.clientY > rect.bottom
  );
}

export function TvPairingModal({ isOpen, onClose }: TvPairingModalProps) {
  const titleId = useId();
  const codeInputId = useId();
  const labelInputId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const pointerDownOnBackdropRef = useRef(false);
  const codeInputRef = useRef<HTMLInputElement>(null);

  const [code, setCode] = useState("");
  const [label, setLabel] = useState(DEFAULT_TV_LABEL);
  const [isPairing, setIsPairing] = useState(false);
  const [pairSuccessMessage, setPairSuccessMessage] = useState<string | null>(null);
  const [pairErrorMessage, setPairErrorMessage] = useState<string | null>(null);

  const [devices, setDevices] = useState<readonly TvDeviceItem[]>([]);
  const [isLoadingDevices, setIsLoadingDevices] = useState(false);
  const [devicesErrorMessage, setDevicesErrorMessage] = useState<string | null>(null);
  const [revokingId, setRevokingId] = useState<string | null>(null);

  const loadDevices = useCallback(async (signal?: AbortSignal): Promise<void> => {
    setIsLoadingDevices(true);
    setDevicesErrorMessage(null);

    try {
      const response = await apiFetch("/api/v1/tv-devices", {
        method: "GET",
        credentials: "same-origin",
        cache: "no-store",
        signal: signal ?? null,
      });

      const payload: unknown = await response.json().catch(() => null);

      if (!response.ok) {
        setDevicesErrorMessage(
          extractApiErrorMessage(payload, "Não foi possível carregar as TVs vinculadas."),
        );
        return;
      }

      const listPayload = payload as TvDevicesListResponse | null;
      const items = Array.isArray(listPayload?.data) ? listPayload.data : [];
      setDevices(items);
    } catch (error: unknown) {
      if (error instanceof DOMException && error.name === "AbortError") {
        return;
      }
      setDevicesErrorMessage("Erro de conexão ao buscar as TVs vinculadas. Tente novamente.");
    } finally {
      if (signal?.aborted !== true) {
        setIsLoadingDevices(false);
      }
    }
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog === null) {
      return;
    }

    if (isOpen) {
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) {
      return;
    }

    const controller = new AbortController();
    setPairSuccessMessage(null);
    setPairErrorMessage(null);
    void loadDevices(controller.signal);

    const focusTimer = window.setTimeout(() => {
      codeInputRef.current?.focus();
    }, 20);

    return () => {
      controller.abort();
      window.clearTimeout(focusTimer);
    };
  }, [isOpen, loadDevices]);

  async function handlePairSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (isPairing) {
      return;
    }

    const normalizedCode = extractNormalizedCode(code);
    if (normalizedCode.length !== PAIRING_CODE_LENGTH) {
      setPairSuccessMessage(null);
      setPairErrorMessage("Digite os 6 caracteres do código exibido na tela da TV.");
      codeInputRef.current?.focus();
      return;
    }

    setIsPairing(true);
    setPairSuccessMessage(null);
    setPairErrorMessage(null);

    const trimmedLabel = label.trim();
    const requestBody: { readonly code: string; readonly label?: string } =
      trimmedLabel.length > 0
        ? { code: normalizedCode, label: trimmedLabel }
        : { code: normalizedCode };

    try {
      const response = await apiFetch("/api/v1/tv-devices", {
        method: "POST",
        credentials: "same-origin",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(requestBody),
      });

      const payload: unknown = await response.json().catch(() => null);

      if (!response.ok) {
        setPairErrorMessage(
          extractApiErrorMessage(
            payload,
            "Código inválido ou expirado. Gere um novo código na TV.",
          ),
        );
        return;
      }

      const pairedDevice = (payload as TvDeviceSingleResponse | null)?.data;
      if (pairedDevice !== undefined) {
        setDevices((current) => [
          pairedDevice,
          ...current.filter((item) => item.id !== pairedDevice.id),
        ]);
      } else {
        void loadDevices();
      }

      setCode("");
      setLabel(DEFAULT_TV_LABEL);
      setPairSuccessMessage("TV vinculada com sucesso! A tela entrará ao vivo em instantes.");
    } catch {
      setPairErrorMessage(
        "Erro de conexão ao vincular a TV. Verifique a internet e tente novamente.",
      );
    } finally {
      setIsPairing(false);
    }
  }

  async function handleRevokeDevice(deviceId: string): Promise<void> {
    if (revokingId !== null) {
      return;
    }

    setRevokingId(deviceId);
    setDevicesErrorMessage(null);

    try {
      const response = await apiFetch(`/api/v1/tv-devices/${encodeURIComponent(deviceId)}`, {
        method: "DELETE",
        credentials: "same-origin",
      });

      const payload: unknown = await response.json().catch(() => null);

      if (!response.ok) {
        setDevicesErrorMessage(
          extractApiErrorMessage(payload, "Não foi possível desvincular esta TV. Tente novamente."),
        );
        return;
      }

      setDevices((current) => current.filter((item) => item.id !== deviceId));
    } catch {
      setDevicesErrorMessage("Erro de conexão ao desvincular a TV. Tente novamente.");
    } finally {
      setRevokingId(null);
    }
  }

  const normalizedCodeLength = extractNormalizedCode(code).length;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onPointerDown={(event) => {
        const dialog = dialogRef.current;
        pointerDownOnBackdropRef.current = dialog !== null && isBackdropPointerEvent(event, dialog);
      }}
      onClick={(event) => {
        const dialog = dialogRef.current;
        const startedOnBackdrop = pointerDownOnBackdropRef.current;
        pointerDownOnBackdropRef.current = false;
        if (startedOnBackdrop && dialog !== null && isBackdropPointerEvent(event, dialog)) {
          onClose();
        }
      }}
      className="m-auto w-[calc(100%-2rem)] max-w-lg overflow-hidden overscroll-contain rounded-2xl border border-neutral-200 bg-white p-0 text-neutral-900 shadow-[0_24px_48px_-12px_rgba(20,26,24,0.28)] backdrop:overflow-hidden backdrop:overscroll-contain backdrop:bg-neutral-950/45 backdrop:backdrop-blur-[2px]"
    >
      {isOpen ? (
        <>
          <div
            aria-hidden="true"
            className="h-1 w-full bg-gradient-to-r from-primary-200 via-primary-200 to-primary-200"
          />

          {/* Header */}
          <div className="flex items-center justify-between gap-3 border-b border-neutral-100 px-5 py-4">
            <div className="flex items-center gap-2.5">
              <span
                aria-hidden="true"
                className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-neutral-200 bg-primary-50 text-primary-700"
              >
                <svg
                  className="h-4.5 w-4.5"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <rect x="2" y="3" width="20" height="14" rx="2" ry="2" />
                  <line x1="8" y1="21" x2="16" y2="21" />
                  <line x1="12" y1="17" x2="12" y2="21" />
                </svg>
              </span>
              <h2 id={titleId} className="text-base font-bold tracking-[-0.01em] text-neutral-900">
                Painel TV da Sala de Espera
              </h2>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar janela"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-neutral-900/70 transition-colors hover:bg-primary-50 hover:text-neutral-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-600 focus-visible:ring-offset-1"
            >
              <svg
                aria-hidden="true"
                className="h-4 w-4"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
          </div>

          {/* Body */}
          <div className="max-h-[calc(100vh-11rem)] space-y-6 overflow-y-auto overscroll-contain px-5 py-5">
            {/* Vincular Nova TV */}
            <section aria-labelledby="vincular-nova-tv-heading">
              <h3 id="vincular-nova-tv-heading" className="text-sm font-bold text-neutral-900">
                Vincular Nova TV
              </h3>
              <p className="mt-1.5 text-sm leading-relaxed text-neutral-900/80">
                Abra{" "}
                <code className="rounded bg-primary-50 px-1.5 py-0.5 font-mono text-xs font-semibold text-primary-700">
                  clinicachang.cloud/painel
                </code>{" "}
                na TV e digite o código de 6 caracteres exibido na tela.
              </p>

              <form
                onSubmit={(event) => {
                  void handlePairSubmit(event);
                }}
                className="mt-4 space-y-3"
                noValidate
              >
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
                  <div className="sm:col-span-5">
                    <label
                      htmlFor={codeInputId}
                      className="block text-xs font-semibold text-neutral-900"
                    >
                      Código da TV
                    </label>
                    <input
                      ref={codeInputRef}
                      id={codeInputId}
                      name="code"
                      type="text"
                      inputMode="text"
                      autoComplete="off"
                      autoCapitalize="characters"
                      autoCorrect="off"
                      enterKeyHint="done"
                      spellCheck={false}
                      maxLength={7}
                      placeholder="A7K-92M"
                      value={code}
                      onChange={(event) => {
                        setCode(formatCodeInput(event.target.value));
                        if (pairErrorMessage !== null) {
                          setPairErrorMessage(null);
                        }
                        if (pairSuccessMessage !== null) {
                          setPairSuccessMessage(null);
                        }
                      }}
                      disabled={isPairing}
                      className="mt-1.5 w-full rounded-lg border border-neutral-200 bg-white px-3 py-2 text-center text-base font-bold tracking-widest tabular-nums text-neutral-900 uppercase placeholder:font-semibold placeholder:tracking-widest placeholder:text-neutral-900/35 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-primary-600/25 disabled:cursor-not-allowed disabled:bg-neutral-50 disabled:opacity-70"
                    />
                  </div>

                  <div className="sm:col-span-7">
                    <label
                      htmlFor={labelInputId}
                      className="block text-xs font-semibold text-neutral-900"
                    >
                      Nome da TV <span className="font-normal text-neutral-900/60">(opcional)</span>
                    </label>
                    <input
                      id={labelInputId}
                      name="label"
                      type="text"
                      maxLength={120}
                      placeholder={DEFAULT_TV_LABEL}
                      value={label}
                      onChange={(event) => {
                        setLabel(event.target.value);
                      }}
                      disabled={isPairing}
                      className="mt-1.5 w-full rounded-lg border border-neutral-200 bg-white px-3 py-2 text-sm text-neutral-900 placeholder:text-neutral-900/40 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-primary-600/25 disabled:cursor-not-allowed disabled:bg-neutral-50 disabled:opacity-70"
                    />
                  </div>
                </div>

                {pairSuccessMessage !== null && (
                  <div
                    role="status"
                    className="flex items-start gap-2 rounded-lg border border-success-200 bg-success-50 px-3 py-2.5 text-sm font-medium text-success-800"
                  >
                    <svg
                      aria-hidden="true"
                      className="mt-0.5 h-4 w-4 shrink-0 text-success-700"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
                      <polyline points="22 4 12 14.01 9 11.01" />
                    </svg>
                    <span>{pairSuccessMessage}</span>
                  </div>
                )}

                {pairErrorMessage !== null && (
                  <div
                    role="alert"
                    className="flex items-start gap-2 rounded-lg border border-danger-200 bg-danger-50 px-3 py-2.5 text-sm font-medium text-danger-800"
                  >
                    <svg
                      aria-hidden="true"
                      className="mt-0.5 h-4 w-4 shrink-0 text-danger-700"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <circle cx="12" cy="12" r="10" />
                      <line x1="12" y1="8" x2="12" y2="12" />
                      <line x1="12" y1="16" x2="12.01" y2="16" />
                    </svg>
                    <span>{pairErrorMessage}</span>
                  </div>
                )}

                <div className="flex justify-end pt-0.5">
                  <button
                    type="submit"
                    disabled={isPairing || normalizedCodeLength < PAIRING_CODE_LENGTH}
                    className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg bg-primary-600 px-4 py-2 text-sm font-semibold text-white shadow-[0_1px_2px_rgba(20,26,24,0.16)] transition-colors hover:bg-primary-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-600 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {isPairing ? "Vinculando..." : "Vincular TV"}
                  </button>
                </div>
              </form>
            </section>

            {/* Divider */}
            <div className="border-t border-neutral-100" />

            {/* TVs Vinculadas */}
            <section aria-labelledby="tvs-vinculadas-heading">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <h3 id="tvs-vinculadas-heading" className="text-sm font-bold text-neutral-900">
                    TVs Vinculadas
                  </h3>
                  {!isLoadingDevices && (
                    <span className="inline-flex min-w-5 items-center justify-center rounded-full border border-neutral-200 bg-primary-50 px-1.5 py-0.5 text-xs font-bold tabular-nums text-primary-700">
                      {devices.length}
                    </span>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => {
                    void loadDevices();
                  }}
                  disabled={isLoadingDevices}
                  className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold text-primary-700 transition-colors hover:bg-primary-50 hover:text-neutral-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-600 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Atualizar
                </button>
              </div>

              {devicesErrorMessage !== null && (
                <div
                  role="alert"
                  className="mt-3 flex items-center justify-between gap-2 rounded-lg border border-danger-200 bg-danger-50 px-3 py-2 text-xs font-medium text-danger-800"
                >
                  <span>{devicesErrorMessage}</span>
                  <button
                    type="button"
                    onClick={() => {
                      void loadDevices();
                    }}
                    className="shrink-0 rounded px-2 py-1 font-semibold text-danger-900 underline underline-offset-2 hover:bg-danger-100"
                  >
                    Tentar novamente
                  </button>
                </div>
              )}

              <div className="mt-3">
                {isLoadingDevices && devices.length === 0 ? (
                  <div className="rounded-xl border border-neutral-100 bg-neutral-50 px-4 py-5 text-center text-sm text-neutral-900/70">
                    Carregando TVs vinculadas...
                  </div>
                ) : devices.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-neutral-200 bg-neutral-50/70 px-4 py-5 text-center text-sm text-neutral-900/75">
                    Nenhuma TV vinculada no momento.
                  </div>
                ) : (
                  <ul className="divide-y divide-neutral-100 overflow-hidden rounded-xl border border-neutral-200 bg-white">
                    {devices.map((device) => {
                      const pairedLabel = formatBahiaDateTime(device.pairedAt);
                      const lastSeenLabel = formatBahiaDateTime(device.lastSeenAt);
                      const isRevokingThis = revokingId === device.id;

                      return (
                        <li
                          key={device.id}
                          className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-3 transition-colors hover:bg-neutral-50/60"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <span
                                aria-hidden="true"
                                className="h-2 w-2 shrink-0 rounded-full bg-success-500"
                              />
                              <p className="truncate text-sm font-semibold text-neutral-900">
                                {device.label}
                              </p>
                            </div>
                            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs tabular-nums text-neutral-900/70">
                              <span>
                                Vinculada:{" "}
                                <strong className="font-medium text-neutral-900/85">
                                  {pairedLabel ?? "—"}
                                </strong>
                              </span>
                              <span>
                                Último acesso:{" "}
                                <strong className="font-medium text-neutral-900/85">
                                  {lastSeenLabel ?? "Aguardando conexão"}
                                </strong>
                              </span>
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() => {
                              void handleRevokeDevice(device.id);
                            }}
                            disabled={revokingId !== null}
                            className="inline-flex min-h-8 shrink-0 items-center rounded-lg border border-danger-200 bg-white px-2.5 py-1 text-xs font-semibold text-danger-700 transition-colors hover:border-danger-300 hover:bg-danger-50 hover:text-danger-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-danger-500 focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            {isRevokingThis ? "Desvinculando..." : "Desvincular"}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </section>
          </div>

          {/* Footer */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-neutral-100 bg-neutral-50/80 px-5 py-3">
            <a
              href="/painel"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-md text-xs font-semibold text-primary-700 underline-offset-4 transition-colors hover:text-neutral-900 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-600 focus-visible:ring-offset-1"
            >
              <span>Abrir Painel neste navegador</span>
              <svg
                aria-hidden="true"
                className="h-3.5 w-3.5"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <line x1="7" y1="17" x2="17" y2="7" />
                <polyline points="7 7 17 7 17 17" />
              </svg>
            </a>

            <button
              type="button"
              onClick={onClose}
              className="inline-flex min-h-8 items-center rounded-lg border border-neutral-200 bg-white px-3 py-1 text-xs font-semibold text-neutral-900 transition-colors hover:border-primary-300 hover:bg-primary-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-600 focus-visible:ring-offset-1"
            >
              Fechar
            </button>
          </div>
        </>
      ) : null}
    </dialog>
  );
}
