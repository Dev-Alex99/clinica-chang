import type { Metadata } from "next";
import { DocumentDownloadClient } from "@/components/public/document-download-client";
import { getDb } from "@/db";
import { resolveEffectiveClinicProfile } from "@/lib/documents/document-render-context";
import { getClinicProfile } from "@/lib/env";
import { logger } from "@/lib/logger";

export const dynamic = "force-dynamic";

/** The clinic is named as configured in `clinic_settings`, like the PDF it shares. */
async function resolveClinicName(): Promise<string> {
  try {
    return (await resolveEffectiveClinicProfile(getDb())).name;
  } catch (error: unknown) {
    logger.warn("Clinic settings unavailable for the shared document page metadata", {
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
    return getClinicProfile().name;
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
