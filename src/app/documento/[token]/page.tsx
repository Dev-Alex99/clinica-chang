import type { Metadata } from "next";
import { DocumentDownloadClient } from "@/components/public/document-download-client";
import { getDb } from "@/db";
import { getClinicBranding } from "@/lib/clinic/clinic-branding";
import { getPlatformName } from "@/lib/env";
import { logger } from "@/lib/logger";

export const dynamic = "force-dynamic";

/** The clinic is named as in its branding, like the PDF it shares. */
async function resolveClinicName(): Promise<string> {
  try {
    return (await getClinicBranding(getDb())).name;
  } catch (error: unknown) {
    logger.warn("Clinic branding unavailable for the shared document page metadata", {
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
    return getPlatformName();
  }
}

export async function generateMetadata(): Promise<Metadata> {
  const clinicName = await resolveClinicName();
  return {
    title: `Documento Clínico — ${clinicName}`,
    description: `Acesse e baixe com segurança seu documento clínico emitido pela ${clinicName}.`,
  };
}

interface PublicDocumentPageProps {
  readonly params: Promise<{ readonly token: string }>;
}

export default async function PublicDocumentPage({ params }: PublicDocumentPageProps) {
  const { token } = await params;

  return <DocumentDownloadClient token={token} />;
}
