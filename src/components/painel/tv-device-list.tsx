"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { InlineAlert } from "@/components/ui/inline-alert";
import { LoadingState } from "@/components/ui/loading-state";
import type { TvDevice } from "./tv-panel-api";

const BAHIA_DATE_TIME = new Intl.DateTimeFormat("pt-BR", {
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
  return Number.isNaN(parsed.getTime()) ? null : BAHIA_DATE_TIME.format(parsed);
}

export interface TvDeviceListProps {
  readonly devices: readonly TvDevice[];
  readonly loading: boolean;
  readonly errorMessage: string | null;
  /** The device whose unpairing is in flight; every other row waits for it. */
  readonly revokingId: string | null;
  readonly onReload: () => void;
  readonly onRevoke: (deviceId: string) => void;
}

function DeviceRow({
  device,
  revokingId,
  onRevoke,
}: {
  readonly device: TvDevice;
  readonly revokingId: string | null;
  readonly onRevoke: (deviceId: string) => void;
}) {
  const [confirming, setConfirming] = useState(false);
  // The confirmation opens on its safe choice, "Cancelar" (the first of its buttons).
  const actionsRef = useRef<HTMLDivElement>(null);
  const isRevokingThis = revokingId === device.id;

  useEffect(() => {
    if (confirming) {
      actionsRef.current?.querySelector("button")?.focus();
    }
  }, [confirming]);

  if (confirming) {
    return (
      <li className="flex flex-col gap-3 py-3">
        <p className="text-sm text-neutral-800">
          Desvincular <strong className="font-semibold">{device.label}</strong>? A TV volta para a
          tela do código até ser vinculada de novo.
        </p>
        <div ref={actionsRef} className="flex justify-end gap-2">
          <Button size="sm" disabled={isRevokingThis} onClick={() => setConfirming(false)}>
            Cancelar
          </Button>
          <Button
            size="sm"
            variant="danger"
            loading={isRevokingThis}
            disabled={revokingId !== null && !isRevokingThis}
            onClick={() => onRevoke(device.id)}
          >
            Desvincular
          </Button>
        </div>
      </li>
    );
  }

  const pairedLabel = formatBahiaDateTime(device.pairedAt);
  const lastSeenLabel = formatBahiaDateTime(device.lastSeenAt);
  return (
    <li className="flex items-center justify-between gap-3 py-3">
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium text-neutral-900">{device.label}</p>
        <p className="mt-0.5 text-xs text-neutral-600 tabular-nums">
          Vinculada em {pairedLabel ?? "—"} · Último acesso {lastSeenLabel ?? "ainda não houve"}
        </p>
      </div>
      <Button
        size="sm"
        variant="ghost"
        disabled={revokingId !== null}
        aria-label={`Desvincular ${device.label}`}
        onClick={() => setConfirming(true)}
      >
        Desvincular
      </Button>
    </li>
  );
}

/** The clinic's paired TVs, each with a confirmed "Desvincular". */
export function TvDeviceList({
  devices,
  loading,
  errorMessage,
  revokingId,
  onReload,
  onRevoke,
}: TvDeviceListProps) {
  const headingId = useId();

  return (
    <section aria-labelledby={headingId}>
      <div className="flex items-center justify-between gap-2">
        <h3 id={headingId} className="text-base font-semibold text-neutral-900">
          TVs vinculadas
        </h3>
        <Button size="sm" variant="ghost" disabled={loading} onClick={onReload}>
          Atualizar
        </Button>
      </div>

      {errorMessage === null ? null : (
        <div className="mt-3">
          <InlineAlert tone="error">
            {errorMessage}{" "}
            <button
              type="button"
              onClick={onReload}
              className="font-medium underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-600"
            >
              Tentar novamente
            </button>
          </InlineAlert>
        </div>
      )}

      <div className="mt-2">
        {loading && devices.length === 0 ? (
          <LoadingState label="Carregando TVs vinculadas" rows={2} />
        ) : devices.length === 0 ? (
          <EmptyState
            title="Nenhuma TV vinculada"
            description="Quando a TV mostrar o código, digite-o acima."
          />
        ) : (
          <ul aria-labelledby={headingId} className="divide-y divide-neutral-200">
            {devices.map((device) => (
              <DeviceRow
                key={device.id}
                device={device}
                revokingId={revokingId}
                onRevoke={onRevoke}
              />
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
