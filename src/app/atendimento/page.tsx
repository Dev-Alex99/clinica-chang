import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { DoctorQueueClient } from "@/components/atendimento/doctor-queue-client";
import { AppShell } from "@/components/layout/app-shell";
import { hasAnyRole } from "@/lib/auth/roles";
import { requireTenantPageContext } from "@/lib/auth/tenant-context";
import { getPlatformName } from "@/lib/env";

export function generateMetadata(): Metadata {
  return {
    title: `Minha Fila Hoje — ${getPlatformName()}`,
    description: "Fila de atendimento em tempo real para médicos e psicólogos.",
  };
}

export default async function AtendimentoPage() {
  const tenant = await requireTenantPageContext();
  const { actor } = tenant;

  if (!hasAnyRole(actor, ["DOCTOR", "PSYCHOLOGIST"])) {
    redirect("/recepcao");
  }

  return (
    <AppShell actor={actor} clinic={tenant.shellClinic} activePath="/atendimento">
      <DoctorQueueClient actor={actor} />
    </AppShell>
  );
}
