import type { Metadata } from "next";
import { DocumentDownloadClient } from "@/components/public/document-download-client";
import { findSharedDocumentClinicName } from "@/lib/documents/share-service";
import { getPlatformName } from "@/lib/env";
import { logger } from "@/lib/logger";
import { privacyNoticeHrefOfPublicPage } from "@/lib/privacy/public-page-privacy-href";

export const dynamic = "force-dynamic";

interface PublicDocumentPageProps {
  readonly params: Promise<{ readonly token: string }>;
}

/**
 * The clinic that issued the link (found by its token), named as on the PDF it shares; `null`
 * when the link finds none.
 */
async function resolveClinicName(token: string): Promise<string | null> {
  try {
    return await findSharedDocumentClinicName(token);
  } catch (error: unknown) {
    logger.warn("Clinic unavailable for the shared document page", {
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
    return null;
  }
}

export async function generateMetadata({ params }: PublicDocumentPageProps): Promise<Metadata> {
  const { token } = await params;
  const clinicName = (await resolveClinicName(token)) ?? getPlatformName();
  return {
    title: `Documento Clínico — ${clinicName}`,
    description: `Acesse e baixe com segurança seu documento clínico emitido pela ${clinicName}.`,
  };
}

export default async function PublicDocumentPage({ params }: PublicDocumentPageProps) {
  const { token } = await params;

  return (
    <DocumentDownloadClient
      token={token}
      clinicName={await resolveClinicName(token)}
      privacyNoticeHref={await privacyNoticeHrefOfPublicPage("shareToken", token)}
      platformName={getPlatformName()}
    />
  );
}
