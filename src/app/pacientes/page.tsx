import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/layout/app-shell";
import { MyPatientsClient } from "@/components/pacientes/my-patients-client";
import { hasRole } from "@/lib/auth/roles";
import { requireTenantPageContext } from "@/lib/auth/tenant-context";
import { getPlatformName } from "@/lib/env";

export function generateMetadata(): Metadata {
  return {
    title: `Meus pacientes — ${getPlatformName()}`,
    description: "Pacientes atendidos pelo profissional, do mais recente ao mais antigo.",
  };
}

/** "Meus pacientes" (spec 07, ticket 01): doctors and psychologists only; reception has its own. */
export default async function MeusPacientesPage() {
  const tenant = await requireTenantPageContext();
  const { actor } = tenant;
  if (!hasRole(actor, "DOCTOR") && !hasRole(actor, "PSYCHOLOGIST")) {
    redirect("/recepcao/pacientes");
  }

  return (
    <AppShell actor={actor} accountName={tenant.accountName} clinic={tenant.shellClinic}>
      <MyPatientsClient />
    </AppShell>
  );
}
