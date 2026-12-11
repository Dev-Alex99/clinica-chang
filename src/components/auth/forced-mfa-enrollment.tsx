"use client";

import { useRouter } from "next/navigation";
import { ClinicaChangLogo } from "@/components/brand/clinica-chang-logo";
import { MfaEnrollment } from "@/components/auth/mfa-enrollment";

/** Blocks the app, like the forced password change, until a mandatory second factor is set up. */
/** The second factor belongs to the account, across clinics: the page carries the platform name. */
export function ForcedMfaEnrollment({ platformName }: { readonly platformName: string }) {
  const router = useRouter();

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-[var(--surface-page)] px-4 py-8">
      <div className="w-full max-w-[440px] overflow-hidden rounded-2xl border border-[var(--brand-aqua-border)] bg-white shadow-[0_8px_24px_rgba(38,53,71,0.07)]">
        <div className="border-b border-[var(--brand-aqua-border)] bg-gradient-to-br from-[#9ED8DF] via-[#BCE6EB] to-[#D7F1F4] px-6 py-5 text-center">
          <div className="flex flex-col items-center">
            <ClinicaChangLogo variant="full" name={platformName} />
          </div>
        </div>
        <div className="space-y-3 p-6">
          <h1 className="text-lg font-bold text-[#263547]">Ative a verificação em duas etapas</h1>
          <p className="text-sm text-slate-700">
            Seu perfil dá acesso a dados sensíveis. Para continuar, proteja sua conta com um segundo
            fator além da senha.
          </p>
          <MfaEnrollment
            finishLabel="Continuar para o sistema"
            onFinished={() => {
              router.push("/");
              router.refresh();
            }}
          />
          <button
            type="button"
            onClick={() => {
              void fetch("/api/auth/logout", {
                method: "POST",
                credentials: "same-origin",
              }).finally(() => {
                router.push("/login");
                router.refresh();
              });
            }}
            className="text-sm font-semibold text-[#1E7A84] underline-offset-2 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84]"
          >
            Sair da conta
          </button>
        </div>
      </div>
    </main>
  );
}
