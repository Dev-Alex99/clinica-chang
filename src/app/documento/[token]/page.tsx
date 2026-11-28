import type { Metadata } from "next";
import { DocumentDownloadClient } from "@/components/public/document-download-client";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Documento Clínico — Clínica Chang",
  description: "Acesse e baixe com segurança seu documento clínico emitido pela Clínica Chang.",
};

interface PublicDocumentPageProps {
  readonly params: Promise<{ readonly token: string }>;
}

export default async function PublicDocumentPage({ params }: PublicDocumentPageProps) {
  const { token } = await params;

  return <DocumentDownloadClient token={token} />;
}
