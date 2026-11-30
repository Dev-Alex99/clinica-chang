import type { Metadata } from "next";
import { ConsentSignClient } from "@/components/public/consent-sign-client";

export const metadata: Metadata = {
  title: "Termo de Consentimento — Clínica Chang",
  description:
    "Assinatura digital de Termo de Consentimento Livre e Esclarecido da Clínica Chang.",
  robots: {
    index: false,
    follow: false,
  },
};

interface PublicConsentPageProps {
  readonly params: Promise<{
    readonly token: string;
  }>;
}

export default async function PublicConsentPage({
  params,
}: PublicConsentPageProps) {
  const { token } = await params;

  return <ConsentSignClient token={token} />;
}
