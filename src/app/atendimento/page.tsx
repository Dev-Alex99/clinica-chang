import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ProfessionalHome } from "@/components/atendimento/home/professional-home";
import { AppShell } from "@/components/layout/app-shell";
import { hasAnyRole } from "@/lib/auth/roles";
import { requireTenantPageContext } from "@/lib/auth/tenant-context";
import { getPlatformName } from "@/lib/env";

export function generateMetadata(): Metadata {
  return {
    title: `Início — ${getPlatformName()}`,
    description: "Fila de hoje, agenda e pendências de médicos e psicólogos.",
  };
}

export default async function AtendimentoPage() {
  const tenant = await requireTenantPageContext();
  const { actor } = tenant;

  if (!hasAnyRole(actor, ["DOCTOR", "PSYCHOLOGIST"])) {
    redirect("/recepcao");
  }

  return (
    <AppShell actor={actor} accountName={tenant.accountName} clinic={tenant.shellClinic}>
      <ProfessionalHome actor={actor} />
    </AppShell>
  );
}
