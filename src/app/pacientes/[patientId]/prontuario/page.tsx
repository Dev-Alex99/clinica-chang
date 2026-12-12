import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { AppShell } from "@/components/layout/app-shell";
import { ReadOnlyChart } from "@/components/prontuario/read-only-chart";
import { hasRole } from "@/lib/auth/roles";
import { requireTenantPageContext } from "@/lib/auth/tenant-context";
import { getPlatformName } from "@/lib/env";

export function generateMetadata(): Metadata {
  return {
    title: `Prontuário — ${getPlatformName()}`,
    description: "Prontuário do paciente, somente leitura.",
  };
}

interface ProntuarioPageProps {
  readonly params: Promise<{ readonly patientId: string }>;
}

/**
 * The read-only chart outside an encounter (spec 03, D5). Doctors and psychologists only; the
 * API asks for a reason when there is no encounter today, and the client opens the dialog.
 */
export default async function ProntuarioPage({ params }: ProntuarioPageProps) {
  const { patientId } = await params;
  const tenant = await requireTenantPageContext();
  const { actor } = tenant;

  const isDoctor = hasRole(actor, "DOCTOR");
  if (!isDoctor && !hasRole(actor, "PSYCHOLOGIST")) {
    redirect("/recepcao");
  }
  const parsedId = z.string().uuid().safeParse(patientId);
  if (!parsedId.success) {
    notFound();
  }

  return (
    <AppShell actor={actor} accountName={tenant.accountName} clinic={tenant.shellClinic}>
      <ReadOnlyChart patientId={parsedId.data} variant={isDoctor ? "MEDICAL" : "PSYCHOLOGY"} />
    </AppShell>
  );
}
