"use client";

import { useRouter } from "next/navigation";
import { ChangePasswordDialog } from "@/components/layout/change-password-dialog";

export function ForcedPasswordChange() {
  const router = useRouter();

  return (
    <main className="min-h-screen bg-[var(--surface-page)]">
      <ChangePasswordDialog
        notice="Sua senha foi definida pela administração. Crie uma senha que só você conheça para continuar."
        onClose={() => {
          // Without a completed change the session stays unauthorized and lands on the login page.
          router.push("/");
          router.refresh();
        }}
      />
    </main>
  );
}
