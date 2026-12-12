"use client";

import { useEffect, useState } from "react";
import { z } from "zod";
import { MfaEnrollment } from "@/components/auth/mfa-enrollment";
import { RememberedDevicesList } from "@/components/auth/remembered-devices-list";
import { Button } from "@/components/ui/button";
import { DialogFrame } from "@/components/ui/dialog-frame";
import { InlineAlert } from "@/components/ui/inline-alert";
import { LoadingState } from "@/components/ui/loading-state";
import { apiFetch } from "@/lib/client/api-fetch";

const statusResponseSchema = z.object({
  status: z.object({
    enabled: z.boolean(),
    required: z.boolean(),
    recoveryCodesRemaining: z.number().int().nonnegative(),
  }),
});
type MfaStatus = z.infer<typeof statusResponseSchema>["status"];

interface MfaSettingsDialogProps {
  readonly onClose: () => void;
}

/** Profile entry point: shows the second-factor status or lets the user enroll voluntarily. */
export function MfaSettingsDialog({ onClose }: MfaSettingsDialogProps) {
  const [status, setStatus] = useState<MfaStatus | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let ignore = false;
    void (async () => {
      try {
        const response = await apiFetch("/api/auth/mfa", { credentials: "same-origin" });
        const parsed = statusResponseSchema.safeParse(await response.json().catch(() => null));
        if (!ignore) {
          if (response.ok && parsed.success) {
            setStatus(parsed.data.status);
          } else {
            setLoadError("Não foi possível carregar a verificação em duas etapas.");
          }
        }
      } catch {
        if (!ignore) {
          setLoadError("Erro de conexão com o servidor. Verifique sua rede.");
        }
      }
    })();
    return () => {
      ignore = true;
    };
  }, []);

  return (
    <DialogFrame
      title="Verificação em duas etapas"
      onClose={onClose}
      actions={
        status?.enabled === false ? undefined : (
          <Button data-dialog-dismiss onClick={onClose}>
            Fechar
          </Button>
        )
      }
    >
      {loadError !== null && <InlineAlert tone="error">{loadError}</InlineAlert>}
      {status === null && loadError === null && (
        <LoadingState label="Carregando a verificação em duas etapas" rows={3} />
      )}
      {status?.enabled === true && (
        <div className="flex flex-col gap-4 text-sm text-neutral-700">
          <InlineAlert tone="success" title="Ativa">
            O login pede o código do aplicativo autenticador, exceto nos dispositivos lembrados.
          </InlineAlert>
          <p>
            Códigos de recuperação disponíveis:{" "}
            <strong className="tabular-nums">{status.recoveryCodesRemaining}</strong>.
          </p>
          <p>
            Perdeu o celular? Peça a um administrador para redefinir sua verificação em duas etapas.
          </p>
          <RememberedDevicesList />
        </div>
      )}
      {status?.enabled === false && <MfaEnrollment finishLabel="Concluir" onFinished={onClose} />}
    </DialogFrame>
  );
}
