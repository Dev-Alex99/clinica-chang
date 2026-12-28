import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { ForcedMfaEnrollment } from "@/components/auth/forced-mfa-enrollment";
import { getMfaStatus } from "@/lib/auth/mfa/mfa-service";
import { resolveSessionContext, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { getPlatformName } from "@/lib/env";

export function generateMetadata(): Metadata {
  return {
    title: `Verificação em duas etapas — ${getPlatformName()}`,
  };
}

export default async function RequiredMfaEnrollmentPage() {
  const token = (await cookies()).get(SESSION_COOKIE_NAME)?.value ?? "";
  const session = await resolveSessionContext(token, { includePendingMfaEnrollment: true });
  if (session.kind === "UNAUTHENTICATED") {
    redirect("/login");
  }
  if (session.kind === "TERMS_ACCEPTANCE_REQUIRED") {
    redirect("/aceitar-termos");
  }
  // The mandate follows the roles of the active clinic, so a clinic comes first.
  if (session.kind === "NO_CLINIC") {
    redirect("/selecionar-clinica");
  }
  const mfa = await getMfaStatus(session.actor);
  if (mfa.enabled) {
    redirect("/");
  }

  return <ForcedMfaEnrollment platformName={getPlatformName()} />;
}
