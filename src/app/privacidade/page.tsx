import type { Metadata } from "next";
import { PrivacyNoticesIndex } from "@/components/public/privacy-notices-index";
import { PublicPageShell } from "@/components/public/public-page-shell";
import { getPlatformName, getPlatformPrivacyEmail } from "@/lib/env";

export const dynamic = "force-dynamic";

export function generateMetadata(): Metadata {
  return { title: `Avisos de Privacidade — ${getPlatformName()}` };
}

/**
 * Linked from the login page, which has no clinic yet. It never lists the clinics (that would
 * publish the platform's customer list): each clinic links its own `/privacidade/<slug>`.
 */
export default function PrivacyNoticesIndexPage() {
  const platformName = getPlatformName();
  return (
    <PublicPageShell clinicName={null} platformName={platformName}>
      <PrivacyNoticesIndex platformName={platformName} contactEmail={getPlatformPrivacyEmail()} />
    </PublicPageShell>
  );
}
