"use client";

import { useCallback, useEffect, useId, useState } from "react";
import type { FormEvent } from "react";
import { TvDeviceList } from "@/components/painel/tv-device-list";
import {
  apiErrorMessage,
  readJson,
  tvDeviceListResponseSchema,
  tvDeviceResponseSchema,
} from "@/components/painel/tv-panel-api";
import type { TvDevice } from "@/components/painel/tv-panel-api";
import { Button } from "@/components/ui/button";
import { DialogFrame } from "@/components/ui/dialog-frame";
import { Field } from "@/components/ui/field";
import { InlineAlert } from "@/components/ui/inline-alert";
import { apiFetch } from "@/lib/client/api-fetch";

export interface TvPairingModalProps {
  readonly isOpen: boolean;
  readonly onClose: () => void;
}

const DEFAULT_TV_LABEL = "TV da sala de espera";
const PAIRING_CODE_LENGTH = 6;
const INCOMPLETE_CODE_MESSAGE = "Digite os 6 caracteres do código exibido na tela da TV.";

/** "g7wc2t" → "G7W-C2T", as the TV shows it. */
function formatCodeInput(rawValue: string): string {
  const cleaned = rawValue
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, PAIRING_CODE_LENGTH);
  return cleaned.length > 3 ? `${cleaned.slice(0, 3)}-${cleaned.slice(3)}` : cleaned;
}

function extractNormalizedCode(formattedCode: string): string {
  return formattedCode.replace(/[^A-Z0-9]/g, "");
}

/**
 * Where the TV should open the panel: this same host. The app answers only on `CANONICAL_HOST`
 * (every other host is redirected there), so it is the host the reception is using right now.
 */
function panelAddress(): string {
  return `${window.location.host}/painel`;
}

/** The reception's "TVs da sala de espera": pair a TV by the code it shows, list and unpair. */
export function TvPairingModal({ isOpen, onClose }: TvPairingModalProps) {
  return isOpen ? <TvPairingDialog onClose={onClose} /> : null;
}

function TvPairingDialog({ onClose }: { readonly onClose: () => void }) {
  const [code, setCode] = useState("");
  const [label, setLabel] = useState(DEFAULT_TV_LABEL);
  const [isPairing, setIsPairing] = useState(false);
  const [codeError, setCodeError] = useState<string | undefined>(undefined);
  const [pairSuccessMessage, setPairSuccessMessage] = useState<string | null>(null);
  const [pairErrorMessage, setPairErrorMessage] = useState<string | null>(null);

  const [devices, setDevices] = useState<readonly TvDevice[]>([]);
  const [isLoadingDevices, setIsLoadingDevices] = useState(true);
  const [devicesErrorMessage, setDevicesErrorMessage] = useState<string | null>(null);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const pairHeadingId = useId();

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

      const payload = await readJson(response);
      const parsed = tvDeviceListResponseSchema.safeParse(payload);
      if (!response.ok || !parsed.success) {
        setDevicesErrorMessage(
          apiErrorMessage(payload, "Não foi possível carregar as TVs vinculadas."),
        );
        return;
      }
      setDevices(parsed.data.data);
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
    const controller = new AbortController();
    void loadDevices(controller.signal);
    return () => {
      controller.abort();
    };
  }, [loadDevices]);

  async function handlePairSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (isPairing) {
      return;
    }

    const normalizedCode = extractNormalizedCode(code);
    if (normalizedCode.length !== PAIRING_CODE_LENGTH) {
      setPairSuccessMessage(null);
      setCodeError(INCOMPLETE_CODE_MESSAGE);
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
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(requestBody),
      });

      const payload = await readJson(response);
      if (!response.ok) {
        setPairErrorMessage(
          apiErrorMessage(payload, "Código inválido ou expirado. Gere um novo código na TV."),
        );
        return;
      }

      const parsed = tvDeviceResponseSchema.safeParse(payload);
      if (parsed.success) {
        const pairedDevice = parsed.data.data;
        setDevices((current) => [
          pairedDevice,
          ...current.filter((item) => item.id !== pairedDevice.id),
        ]);
      } else {
        void loadDevices();
      }

      setCode("");
      setLabel(DEFAULT_TV_LABEL);
      setPairSuccessMessage("TV vinculada. A tela entra ao vivo em instantes.");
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

      if (!response.ok) {
        setDevicesErrorMessage(
          apiErrorMessage(
            await readJson(response),
            "Não foi possível desvincular esta TV. Tente novamente.",
          ),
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

  return (
    <DialogFrame title="TVs da sala de espera" onClose={onClose} busy={isPairing}>
      <div className="flex flex-col gap-6">
        <section aria-labelledby={pairHeadingId}>
          <h3 id={pairHeadingId} className="text-base font-semibold text-neutral-900">
            Vincular nova TV
          </h3>
          <p className="mt-1 text-sm text-neutral-700">
            Abra <strong className="font-semibold text-neutral-900">{panelAddress()}</strong> no
            navegador da TV e digite aqui o código de 6 caracteres que aparece na tela.{" "}
            <a
              href="/painel"
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium text-primary-700 underline underline-offset-2 hover:text-primary-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-600"
            >
              Abrir o painel neste navegador
            </a>
          </p>

          <form
            method="post"
            onSubmit={(event) => {
              void handlePairSubmit(event);
            }}
            className="mt-4 flex flex-col gap-3"
            noValidate
          >
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
              <Field label="Código da TV" error={codeError}>
                {(control) => (
                  <input
                    {...control}
                    data-autofocus
                    name="code"
                    type="text"
                    autoComplete="off"
                    autoCapitalize="characters"
                    autoCorrect="off"
                    enterKeyHint="done"
                    spellCheck={false}
                    maxLength={7}
                    placeholder="A7K-92M"
                    value={code}
                    onChange={(event) => {
                      const next = formatCodeInput(event.target.value);
                      setCode(next);
                      setPairErrorMessage(null);
                      setPairSuccessMessage(null);
                      setCodeError(
                        extractNormalizedCode(next).length === PAIRING_CODE_LENGTH
                          ? undefined
                          : INCOMPLETE_CODE_MESSAGE,
                      );
                    }}
                    disabled={isPairing}
                    className={`${control.className} text-center text-base font-semibold tracking-widest tabular-nums`}
                  />
                )}
              </Field>
              <Field label="Nome da TV (opcional)">
                {(control) => (
                  <input
                    {...control}
                    name="label"
                    type="text"
                    maxLength={120}
                    placeholder={DEFAULT_TV_LABEL}
                    value={label}
                    onChange={(event) => {
                      setLabel(event.target.value);
                    }}
                    disabled={isPairing}
                  />
                )}
              </Field>
            </div>

            {pairSuccessMessage === null ? null : (
              <InlineAlert tone="success">{pairSuccessMessage}</InlineAlert>
            )}
            {pairErrorMessage === null ? null : (
              <InlineAlert tone="error">{pairErrorMessage}</InlineAlert>
            )}

            <div className="flex justify-end">
              <Button type="submit" variant="primary" loading={isPairing}>
                Vincular TV
              </Button>
            </div>
          </form>
        </section>

        <div className="border-t border-neutral-200" />

        <TvDeviceList
          devices={devices}
          loading={isLoadingDevices}
          errorMessage={devicesErrorMessage}
          revokingId={revokingId}
          onReload={() => {
            void loadDevices();
          }}
          onRevoke={(deviceId) => {
            void handleRevokeDevice(deviceId);
          }}
        />
      </div>
    </DialogFrame>
  );
}
