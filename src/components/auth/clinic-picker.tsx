"use client";

import { useState } from "react";
import { z } from "zod";
import { ChevronRightIcon } from "@/components/ui/icons";
import { InlineAlert } from "@/components/ui/inline-alert";
import { AuthCard, AuthPage } from "./auth-page";
import { InvitationCodeForm } from "./invitation-code-form";
import { SignOutButton } from "./sign-out-button";
import { timedFetch } from "@/lib/client/timed-fetch";

export interface PickableClinic {
  readonly clinicId: string;
  readonly displayName: string;
}

export interface ClinicPickerProps {
  /** Platform name (`PLATFORM_NAME`): the user is not inside any clinic yet. */
  readonly platformName: string;
  readonly clinics: readonly PickableClinic[];
  /** Clinic the session works in now, if any (switching from the header). */
  readonly activeClinicId: string | null;
  /** Full page navigation, so the chosen clinic starts with no state from the previous one. */
  readonly navigate?: (path: string) => void;
}

const selectedSchema = z.object({ data: z.object({ mfaSetupRequired: z.boolean() }) });
const errorSchema = z.object({ error: z.object({ message: z.string() }) });

function assignLocation(path: string): void {
  window.location.assign(path);
}

export function ClinicPicker({
  platformName,
  clinics,
  activeClinicId,
  navigate = assignLocation,
}: ClinicPickerProps) {
  const [pendingClinicId, setPendingClinicId] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  async function select(clinicId: string): Promise<void> {
    setPendingClinicId(clinicId);
    setErrorMessage(null);
    try {
      const response = await timedFetch("/api/auth/active-clinic", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clinicId }),
      });
      const body: unknown = await response.json().catch(() => null);
      const selected = selectedSchema.safeParse(body);
      if (response.ok && selected.success) {
        navigate(selected.data.data.mfaSetupRequired ? "/configurar-mfa" : "/");
        return;
      }
      if (response.status === 401) {
        navigate("/login");
        return;
      }
      const parsedError = errorSchema.safeParse(body);
      setErrorMessage(
        parsedError.success
          ? parsedError.data.error.message
          : "Não foi possível selecionar a clínica. Tente novamente.",
      );
    } catch {
      setErrorMessage("Erro de conexão com o servidor. Verifique sua rede e tente novamente.");
    }
    setPendingClinicId(null);
  }

  return (
    <AuthPage platformName={platformName}>
      <AuthCard
        level={1}
        title="Selecione a clínica"
        description="Tudo o que você registrar ficará na clínica escolhida. Você pode trocar depois pelo menu da conta."
      >
        <div className="flex flex-col gap-4">
          {errorMessage !== null && <InlineAlert tone="error">{errorMessage}</InlineAlert>}

          {clinics.length === 0 ? (
            <p className="text-sm text-neutral-700">
              Sua conta ainda não tem acesso ativo a nenhuma clínica. Se recebeu um código de
              convite, use-o abaixo; caso contrário, fale com a administração da clínica.
            </p>
          ) : (
            <ul className="flex flex-col gap-2">
              {clinics.map((clinic) => {
                const isActive = clinic.clinicId === activeClinicId;
                return (
                  <li key={clinic.clinicId}>
                    <button
                      type="button"
                      aria-current={isActive ? "true" : undefined}
                      disabled={pendingClinicId !== null}
                      onClick={() => {
                        void select(clinic.clinicId);
                      }}
                      className="flex min-h-12 w-full items-center justify-between gap-3 rounded-lg border border-neutral-200 bg-white px-4 py-2.5 text-left text-sm font-semibold text-neutral-900 transition-colors hover:border-primary-300 hover:bg-primary-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-600 disabled:cursor-not-allowed disabled:opacity-60 aria-[current=true]:border-primary-300"
                    >
                      <span className="min-w-0">{clinic.displayName}</span>
                      <span className="inline-flex shrink-0 items-center gap-1 text-sm font-medium text-primary-700">
                        {pendingClinicId === clinic.clinicId
                          ? "Entrando…"
                          : isActive
                            ? "Clínica atual"
                            : "Entrar"}
                        <ChevronRightIcon />
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}

          <SignOutButton
            onSignedOut={() => {
              navigate("/login");
            }}
          />
        </div>
      </AuthCard>

      <AuthCard
        level={2}
        title="Usar código de convite"
        description="Recebeu um código de convite de uma clínica? Informe-o para entrar na equipe dela."
      >
        <InvitationCodeForm navigate={navigate} />
      </AuthCard>
    </AuthPage>
  );
}
