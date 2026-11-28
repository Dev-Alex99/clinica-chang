import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { DoctorQueueClient } from "@/components/atendimento/doctor-queue-client";
import { AppShell } from "@/components/layout/app-shell";
import { hasAnyRole } from "@/lib/auth/roles";
import { getCurrentActor } from "@/lib/auth/session";

export const metadata: Metadata = {
  title: "Minha Fila Hoje — Clínica Chang",
  description: "Fila de atendimento em tempo real para médicos e psicólogos.",
};

export default async function AtendimentoPage() {
  const actor = await getCurrentActor();

  if (actor === null) {
    redirect("/login");
  }

  if (!hasAnyRole(actor, ["DOCTOR", "PSYCHOLOGIST"])) {
    redirect("/recepcao");
  }

  return (
    <AppShell actor={actor} activePath="/atendimento">
      <DoctorQueueClient actor={actor} />
    </AppShell>
  );
}
