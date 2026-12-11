import type { Metadata } from "next";
import { DocumentDownloadClient } from "@/components/public/document-download-client";
import { findSharedDocumentClinicName } from "@/lib/documents/share-service";
import { getPlatformName } from "@/lib/env";
import { logger } from "@/lib/logger";

export const dynamic = "force-dynamic";

interface PublicDocumentPageProps {
  readonly params: Promise<{ readonly token: string }>;
}

/** The clinic that issued the link (found by its token), named as on the PDF it shares. */
async function resolveClinicName(token: string): Promise<string> {
  try {
    return (await findSharedDocumentClinicName(token)) ?? getPlatformName();
  } catch (error: unknown) {
    logger.warn("Clinic unavailable for the shared document page metadata", {
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
    return getPlatformName();
  }
}

export async function generateMetadata({ params }: PublicDocumentPageProps): Promise<Metadata> {
  const { token } = await params;
  const clinicName = await resolveClinicName(token);
  return {
    title: `Documento Clínico — ${clinicName}`,
    description: `Acesse e baixe com segurança seu documento clínico emitido pela ${clinicName}.`,
  };
}

export default async function PublicDocumentPage({ params }: PublicDocumentPageProps) {
  const { token } = await params;

  return <DocumentDownloadClient token={token} brandName={await resolveClinicName(token)} />;
}
