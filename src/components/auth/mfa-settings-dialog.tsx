"use client";

import { useEffect, useId, useState } from "react";
import { z } from "zod";
import { MfaEnrollment } from "@/components/auth/mfa-enrollment";
import { RememberedDevicesList } from "@/components/auth/remembered-devices-list";
import { ModalDialog } from "@/components/shared/modal-dialog";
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
  const titleId = useId();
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
    <ModalDialog
      labelledBy={titleId}
      onClose={onClose}
      className="max-w-md rounded-2xl border-neutral-200 p-6"
    >
      <h2 id={titleId} className="text-lg font-bold text-neutral-900">
        Verificação em duas etapas
      </h2>
      <div className="mt-3">
        {loadError !== null && (
          <p
            role="alert"
            className="rounded-lg border border-danger-200 bg-danger-50 px-3 py-2 text-sm font-medium text-danger-800"
          >
            {loadError}
          </p>
        )}
        {status === null && loadError === null && (
          <p className="text-sm text-neutral-600">Carregando...</p>
        )}
        {status?.enabled === true && (
          <div className="space-y-2 text-sm text-neutral-700">
            <p className="font-semibold text-success-800">
              Ativa: o login pede o código do aplicativo autenticador, exceto nos dispositivos
              lembrados.
            </p>
            <p>
              Códigos de recuperação disponíveis: <strong>{status.recoveryCodesRemaining}</strong>.
            </p>
            <p>
              Perdeu o celular? Peça a um administrador para redefinir sua verificação em duas
              etapas.
            </p>
            <RememberedDevicesList />
          </div>
        )}
        {status?.enabled === false && <MfaEnrollment finishLabel="Concluir" onFinished={onClose} />}
      </div>
      <div className="mt-4 flex justify-end">
        <button
          type="button"
          data-dialog-dismiss
          onClick={onClose}
          className="min-h-10 rounded-lg border border-neutral-300 bg-white px-4 py-2 text-sm font-semibold text-neutral-900 hover:bg-neutral-50"
        >
          Fechar
        </button>
      </div>
    </ModalDialog>
  );
}
