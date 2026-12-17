import type { Metadata } from "next";
import { ConsentSignClient } from "@/components/public/consent-sign-client";
import {
  findPublicPageClinicName,
  publicPageClinicName,
} from "@/lib/clinic/public-page-clinic-name";
import { getPublicConsentByToken } from "@/lib/consents/consent-service";
import { getPlatformName } from "@/lib/env";
import { privacyNoticeHrefOfPublicPage } from "@/lib/privacy/public-page-privacy-href";

export const dynamic = "force-dynamic";

interface PublicConsentPageProps {
  readonly params: Promise<{
    readonly token: string;
  }>;
}

export async function generateMetadata({ params }: PublicConsentPageProps): Promise<Metadata> {
  const { token } = await params;
  const clinicName = await publicPageClinicName(() => getPublicConsentByToken(token));
  return {
    title: `Termo de Consentimento — ${clinicName}`,
    description: `Assinatura digital de Termo de Consentimento Livre e Esclarecido da ${clinicName}.`,
    robots: {
      index: false,
      follow: false,
    },
  };
}

export default async function PublicConsentPage({ params }: PublicConsentPageProps) {
  const { token } = await params;
  const clinicName = await findPublicPageClinicName(() => getPublicConsentByToken(token));

  return (
    <ConsentSignClient
      token={token}
      clinicName={clinicName}
      privacyNoticeHref={await privacyNoticeHrefOfPublicPage("consentToken", token)}
      platformName={getPlatformName()}
    />
  );
}
