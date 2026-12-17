import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PrivacyNoticeView } from "@/components/public/privacy-notice-view";
import { PublicPageShell } from "@/components/public/public-page-shell";
import { getPlatformName } from "@/lib/env";
import { buildPrivacyNotice } from "@/lib/privacy/privacy-notice-content";
import { getPublicPrivacyNotice } from "@/lib/privacy/privacy-notice-service";

export const dynamic = "force-dynamic";

interface PrivacyNoticePageProps {
  readonly params: Promise<{ readonly clinicSlug: string }>;
}

export async function generateMetadata({ params }: PrivacyNoticePageProps): Promise<Metadata> {
  const { clinicSlug } = await params;
  const clinic = await getPublicPrivacyNotice(clinicSlug);
  const name = clinic?.displayName ?? getPlatformName();
  return {
    title: `Aviso de Privacidade — ${name}`,
    description: `Como a ${name} trata os dados pessoais e de saúde dos seus pacientes (LGPD).`,
  };
}

/** The patient privacy notice of one clinic (LGPD art. 9), public, with its own data filled in. */
export default async function PrivacyNoticePage({ params }: PrivacyNoticePageProps) {
  const { clinicSlug } = await params;
  const clinic = await getPublicPrivacyNotice(clinicSlug);
  if (clinic === null) {
    notFound();
  }
  const platformName = getPlatformName();
  return (
    <PublicPageShell clinicName={clinic.displayName} platformName={platformName} width="lg">
      <PrivacyNoticeView notice={buildPrivacyNotice(clinic, platformName)} />
    </PublicPageShell>
  );
}
