"use client";

import { useRouter } from "next/navigation";
import { CuraDeskLogo } from "@/components/brand/curadesk-logo";
import { MfaEnrollment } from "@/components/auth/mfa-enrollment";

/** Blocks the app, like the forced password change, until a mandatory second factor is set up. */
/** The second factor belongs to the account, across clinics: the page carries the platform name. */
export function ForcedMfaEnrollment({ platformName }: { readonly platformName: string }) {
  const router = useRouter();

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-neutral-50 px-4 py-10">
      <div className="w-full max-w-[440px] rounded-2xl border border-neutral-200 bg-white shadow-[0_1px_2px_rgba(20,26,24,0.04),0_16px_40px_-20px_rgba(20,26,24,0.18)]">
        <div className="px-6 pt-7">
          <CuraDeskLogo className="h-8 w-auto" />
        </div>
        <div className="space-y-3 p-6">
          <h1 className="font-display text-xl font-semibold text-neutral-950">
            Ative a verificação em duas etapas
          </h1>
          <p className="text-sm text-neutral-700">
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
            className="text-sm font-semibold text-primary-700 underline-offset-2 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-600"
          >
            Sair da conta
          </button>
        </div>
      </div>

      <p className="mt-6 text-center text-xs text-neutral-600">
        {platformName} · Gestão clínica e prontuário eletrônico
      </p>
    </main>
  );
}
