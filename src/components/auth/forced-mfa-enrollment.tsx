"use client";

import { useRouter } from "next/navigation";
import { AuthCard, AuthPage } from "@/components/auth/auth-page";
import { MfaEnrollment } from "@/components/auth/mfa-enrollment";
import { SignOutButton } from "@/components/auth/sign-out-button";

/**
 * Blocks the app, like the forced password change, until a mandatory second factor is set up.
 * The second factor belongs to the account, across clinics: the page carries the platform name.
 */
export function ForcedMfaEnrollment({ platformName }: { readonly platformName: string }) {
  const router = useRouter();

  return (
    <AuthPage platformName={platformName} width="md">
      <AuthCard
        level={1}
        title="Ative a verificação em duas etapas"
        description="Seu perfil dá acesso a dados sensíveis. Para continuar, proteja sua conta com um segundo fator além da senha."
      >
        <div className="flex flex-col gap-4">
          <MfaEnrollment
            finishLabel="Continuar para o sistema"
            onFinished={() => {
              router.push("/");
              router.refresh();
            }}
          />
          <SignOutButton
            onSignedOut={() => {
              router.push("/login");
              router.refresh();
            }}
          />
        </div>
      </AuthCard>
    </AuthPage>
  );
}
