"use client";

import { useRouter } from "next/navigation";
import { AuthCard, AuthPage } from "@/components/auth/auth-page";
import { ChangePasswordFields, useChangePassword } from "@/components/auth/change-password-form";
import { SignOutButton } from "@/components/auth/sign-out-button";
import { Button } from "@/components/ui/button";
import { InlineAlert } from "@/components/ui/inline-alert";

interface ForcedPasswordChangeProps {
  /**
   * The account still owes a new password (a temporary one set by an administrator): the page
   * says so. A user who opens /trocar-senha on their own sees no such notice.
   */
  readonly forced: boolean;
  /** Where to go once the password is saved: the app, the clinic picker or the MFA enrollment. */
  readonly nextPath: string;
  readonly platformName: string;
}

const FORM_ID = "trocar-senha-form";

/** /trocar-senha: the password belongs to the account, so the page carries the platform name. */
export function ForcedPasswordChange({
  forced,
  nextPath,
  platformName,
}: ForcedPasswordChangeProps) {
  const router = useRouter();
  const state = useChangePassword();

  function goOn(path: string): void {
    router.push(path);
    router.refresh();
  }

  return (
    <AuthPage platformName={platformName}>
      <AuthCard
        level={1}
        title={forced ? "Defina uma nova senha" : "Alterar senha"}
        description={
          forced
            ? "Sua senha foi definida pela administração. Crie uma senha que só você conheça para continuar."
            : undefined
        }
      >
        {state.isDone ? (
          <div className="flex flex-col gap-4">
            <InlineAlert tone="success">Senha alterada com sucesso.</InlineAlert>
            <div className="grid">
              <Button variant="primary" onClick={() => goOn(nextPath)}>
                Continuar
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-5">
            <ChangePasswordFields formId={FORM_ID} state={state} />
            <div className="grid gap-2">
              <Button type="submit" form={FORM_ID} variant="primary" loading={state.isSubmitting}>
                Salvar nova senha
              </Button>
              {forced ? (
                <SignOutButton onSignedOut={() => goOn("/login")} />
              ) : (
                <Button variant="ghost" onClick={() => goOn(nextPath)}>
                  Voltar sem alterar
                </Button>
              )}
            </div>
          </div>
        )}
      </AuthCard>
    </AuthPage>
  );
}
