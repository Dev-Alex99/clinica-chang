import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { TermsAcceptanceForm } from "@/components/auth/terms-acceptance-form";
import { safeNextPath } from "@/lib/auth/next-path";
import { SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { getTermsAcceptanceGateState } from "@/lib/auth/terms-acceptance-service";
import { getPlatformName, getPlatformPrivacyEmail } from "@/lib/env";
import { buildPlatformTerms } from "@/lib/privacy/platform-terms-content";

export const dynamic = "force-dynamic";

export function generateMetadata(): Metadata {
  return {
    title: `Termos de Uso da Plataforma — ${getPlatformName()}`,
  };
}

interface AcceptTermsPageProps {
  readonly searchParams: Promise<Readonly<Record<string, string | string[] | undefined>>>;
}

/**
 * Mandatory Platform Terms of Use acceptance gate (LGPD ticket 6).
 * Gate order: `trocar-senha` -> `aceitar-termos` -> `selecionar-clinica` -> `configurar-mfa`.
 */
export default async function AcceptPlatformTermsPage({ searchParams }: AcceptTermsPageProps) {
  const { next } = await searchParams;
  const nextPath = safeNextPath(typeof next === "string" ? next : null);
  const token = (await cookies()).get(SESSION_COOKIE_NAME)?.value ?? "";
  const gate = await getTermsAcceptanceGateState(token, nextPath);

  switch (gate.kind) {
    case "UNAUTHENTICATED":
      redirect("/login");
    case "PASSWORD_CHANGE_REQUIRED":
      redirect("/trocar-senha");
    case "ALREADY_ACCEPTED":
      redirect(gate.nextPath);
    case "PENDING": {
      const platformName = getPlatformName();
      const terms = buildPlatformTerms(platformName, getPlatformPrivacyEmail());
      return <TermsAcceptanceForm platformName={platformName} terms={terms} nextPath={nextPath} />;
    }
  }
}
