import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { ForcedPasswordChange } from "@/components/layout/forced-password-change";
import { getMfaStatus } from "@/lib/auth/mfa/mfa-service";
import {
  findSessionIdentity,
  resolveSessionContext,
  SESSION_COOKIE_NAME,
} from "@/lib/auth/session";
import { hasUserAcceptedCurrentTerms } from "@/lib/auth/terms-acceptance-service";
import { getPlatformName } from "@/lib/env";

export function generateMetadata(): Metadata {
  return {
    title: `Definir nova senha — ${getPlatformName()}`,
  };
}

export default async function ChangeRequiredPasswordPage() {
  const token = (await cookies()).get(SESSION_COOKIE_NAME)?.value ?? "";
  // The password belongs to the account, so it comes before terms acceptance and choosing a clinic.
  const session = await resolveSessionContext(token, {
    includePendingPasswordChange: true,
    includePendingTermsAcceptance: true,
    includePendingMfaEnrollment: true,
  });
  if (session.kind === "UNAUTHENTICATED") {
    redirect("/login");
  }
  // The same live session without the opt-in is refused only while it owes a new password.
  const forced = (await findSessionIdentity(token)) === null;
  const platformName = getPlatformName();
  const termsAccepted = await hasUserAcceptedCurrentTerms(session.identity.userId);
  if (!termsAccepted) {
    return (
      <ForcedPasswordChange
        forced={forced}
        nextPath="/aceitar-termos"
        platformName={platformName}
      />
    );
  }
  if (session.kind === "NO_CLINIC") {
    return (
      <ForcedPasswordChange
        forced={forced}
        nextPath="/selecionar-clinica"
        platformName={platformName}
      />
    );
  }
  const mfa = await getMfaStatus(session.actor);

  return (
    <ForcedPasswordChange
      forced={forced}
      nextPath={mfa.required && !mfa.enabled ? "/configurar-mfa" : "/"}
      platformName={platformName}
    />
  );
}
