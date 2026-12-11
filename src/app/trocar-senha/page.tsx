import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { ForcedPasswordChange } from "@/components/layout/forced-password-change";
import { getMfaStatus } from "@/lib/auth/mfa/mfa-service";
import { resolveSessionContext, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { getPlatformName } from "@/lib/env";

export function generateMetadata(): Metadata {
  return {
    title: `Definir nova senha — ${getPlatformName()}`,
  };
}

export default async function ChangeRequiredPasswordPage() {
  const token = (await cookies()).get(SESSION_COOKIE_NAME)?.value ?? "";
  // The password belongs to the account, so it comes before choosing a clinic.
  const session = await resolveSessionContext(token, {
    includePendingPasswordChange: true,
    includePendingMfaEnrollment: true,
  });
  if (session.kind === "UNAUTHENTICATED") {
    redirect("/login");
  }
  if (session.kind === "NO_CLINIC") {
    return <ForcedPasswordChange nextPath="/selecionar-clinica" />;
  }
  const mfa = await getMfaStatus(session.actor);

  return <ForcedPasswordChange nextPath={mfa.required && !mfa.enabled ? "/configurar-mfa" : "/"} />;
}
