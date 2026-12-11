"use client";

import { useState } from "react";
import { z } from "zod";
import { ClinicaChangLogo } from "@/components/brand/clinica-chang-logo";
import { InvitationCodeForm } from "./invitation-code-form";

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
      const response = await fetch("/api/auth/active-clinic", {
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
    <main className="flex min-h-screen flex-col items-center justify-center bg-[var(--surface-page)] px-4 py-8">
      <div className="w-full max-w-[440px] overflow-hidden rounded-2xl border border-[var(--brand-aqua-border)] bg-white shadow-[0_8px_24px_rgba(38,53,71,0.07)]">
        <div className="border-b border-[var(--brand-aqua-border)] bg-gradient-to-br from-[#9ED8DF] via-[#BCE6EB] to-[#D7F1F4] px-6 py-5 text-center">
          <div className="flex flex-col items-center">
            <ClinicaChangLogo variant="full" name={platformName} />
          </div>
        </div>

        <div className="space-y-4 p-6">
          <div>
            <h1 className="text-lg font-bold text-[#263547]">Selecione a clínica</h1>
            <p className="mt-1 text-sm text-[#263547]/85">
              Tudo o que você registrar ficará na clínica escolhida. Você pode trocar depois pelo
              cabeçalho.
            </p>
          </div>

          {errorMessage !== null && (
            <p
              role="alert"
              className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm font-medium text-red-800"
            >
              {errorMessage}
            </p>
          )}

          {clinics.length === 0 ? (
            <p className="text-sm text-[#263547]/85">
              Sua conta ainda não tem acesso ativo a nenhuma clínica. Se recebeu um código de
              convite, informe-o abaixo; caso contrário, fale com a administração da clínica.
            </p>
          ) : (
            <ul className="space-y-2">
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
                      className="flex min-h-12 w-full items-center justify-between gap-3 rounded-lg border border-[var(--brand-aqua-border)] bg-white px-4 py-2.5 text-left text-sm font-semibold text-[#263547] transition-colors hover:border-[#9ED8DF] hover:bg-[#E6F6F8] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84] disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      <span>{clinic.displayName}</span>
                      <span className="text-xs font-medium text-[#1E7A84]">
                        {pendingClinicId === clinic.clinicId
                          ? "Entrando..."
                          : isActive
                            ? "Clínica atual"
                            : "Entrar"}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}

          <InvitationCodeForm navigate={navigate} />

          <button
            type="button"
            onClick={() => {
              void fetch("/api/auth/logout", {
                method: "POST",
                credentials: "same-origin",
              }).finally(() => {
                navigate("/login");
              });
            }}
            className="w-full text-center text-sm font-semibold text-[#263547]/80 underline-offset-2 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84]"
          >
            Sair da conta
          </button>
        </div>
      </div>
    </main>
  );
}
