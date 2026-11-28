import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AdminDashboardClient } from "@/components/admin/admin-dashboard-client";
import { AppShell } from "@/components/layout/app-shell";
import { hasRole } from "@/lib/auth/roles";
import { getCurrentActor } from "@/lib/auth/session";

export const metadata: Metadata = {
  title: "Administração & Auditoria LGPD — Clínica Chang",
  description:
    "Painel operacional de consultórios, profissionais e trilha de auditoria LGPD sem acesso a dados clínicos ou psicológicos.",
};

export default async function AdminPage() {
  const actor = await getCurrentActor();

  if (actor === null) {
    redirect("/login");
  }

  if (!hasRole(actor, "ADMIN")) {
    redirect("/recepcao");
  }

  return (
    <AppShell actor={actor} activePath="/admin">
      <AdminDashboardClient />
    </AppShell>
  );
}
