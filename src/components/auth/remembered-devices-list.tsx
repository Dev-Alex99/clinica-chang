"use client";

import { useCallback, useEffect, useId, useState } from "react";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { InlineAlert } from "@/components/ui/inline-alert";
import { LoadingState } from "@/components/ui/loading-state";
import { apiFetch } from "@/lib/client/api-fetch";

const DEVICES_URL = "/api/auth/mfa/remembered-devices";

const devicesResponseSchema = z.object({
  devices: z.array(
    z.object({
      id: z.string().uuid(),
      label: z.string(),
      createdAt: z.string(),
      lastUsedAt: z.string().nullable(),
      expiresAt: z.string(),
    }),
  ),
});
type RememberedDevice = z.infer<typeof devicesResponseSchema>["devices"][number];

const DATE_FORMAT = new Intl.DateTimeFormat("pt-BR", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  timeZone: "America/Bahia",
});

function formatDate(iso: string): string {
  return DATE_FORMAT.format(new Date(iso));
}

/**
 * "Dispositivos lembrados": the browsers that skip the authenticator code at login for 30 days,
 * each with "Esquecer", plus "Esquecer todos os dispositivos".
 */
export function RememberedDevicesList() {
  const headingId = useId();
  const [devices, setDevices] = useState<readonly RememberedDevice[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (): Promise<void> => {
    try {
      const response = await apiFetch(DEVICES_URL, { credentials: "same-origin" });
      const parsed = devicesResponseSchema.safeParse(await response.json().catch(() => null));
      if (response.ok && parsed.success) {
        setDevices(parsed.data.devices);
        setError(null);
      } else {
        setError("Não foi possível carregar os dispositivos lembrados.");
      }
    } catch {
      setError("Erro de conexão com o servidor. Verifique sua rede.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function forget(url: string): Promise<void> {
    setBusy(true);
    try {
      const response = await apiFetch(url, { method: "DELETE", credentials: "same-origin" });
      // 404: already forgotten elsewhere; the reloaded list shows the current state either way.
      if (!response.ok && response.status !== 404) {
        setError("Não foi possível esquecer o dispositivo. Tente novamente.");
        return;
      }
      await load();
    } catch {
      setError("Erro de conexão com o servidor. Verifique sua rede.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby={headingId} className="mt-4 border-t border-neutral-200 pt-4">
      <h3 id={headingId} className="text-sm font-semibold text-neutral-900">
        Dispositivos lembrados
      </h3>
      <p className="mt-1 text-xs text-neutral-600">
        Nestes navegadores o login pede só a senha, por até 30 dias.
      </p>
      {error !== null && (
        <div className="mt-2">
          <InlineAlert tone="error">{error}</InlineAlert>
        </div>
      )}
      {devices === null && error === null && (
        <LoadingState label="Carregando dispositivos lembrados" rows={1} />
      )}
      {devices?.length === 0 && (
        <p className="mt-2 text-sm text-neutral-600">Nenhum dispositivo lembrado.</p>
      )}
      {devices !== null && devices.length > 0 && (
        <>
          <ul className="mt-2 divide-y divide-neutral-200 rounded-lg border border-neutral-200">
            {devices.map((device) => (
              <li
                key={device.id}
                aria-label={device.label}
                className="flex items-center justify-between gap-3 px-3 py-2"
              >
                <div className="min-w-0 text-sm">
                  <p className="truncate font-semibold text-neutral-900">{device.label}</p>
                  <p className="text-xs text-neutral-600">
                    Lembrado em {formatDate(device.createdAt)} ·{" "}
                    {device.lastUsedAt === null
                      ? "Ainda não usado"
                      : `Último uso em ${formatDate(device.lastUsedAt)}`}
                  </p>
                </div>
                <Button
                  size="sm"
                  disabled={busy}
                  onClick={() => void forget(`${DEVICES_URL}/${device.id}`)}
                >
                  Esquecer
                </Button>
              </li>
            ))}
          </ul>
          <div className="mt-2">
            <Button size="sm" disabled={busy} onClick={() => void forget(DEVICES_URL)}>
              Esquecer todos os dispositivos
            </Button>
          </div>
        </>
      )}
    </section>
  );
}
