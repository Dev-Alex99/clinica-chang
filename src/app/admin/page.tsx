import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AdminDashboardClient } from "@/components/admin/admin-dashboard-client";
import { AppShell } from "@/components/layout/app-shell";
import { hasRole } from "@/lib/auth/roles";
import { requireTenantPageContext } from "@/lib/auth/tenant-context";
import { getPlatformName } from "@/lib/env";

export function generateMetadata(): Metadata {
  return {
    title: `Administração — ${getPlatformName()}`,
    description: "Painel operacional de consultórios, profissionais e registro de atividades.",
  };
}

export default async function AdminPage() {
  const tenant = await requireTenantPageContext();
  const { actor } = tenant;

  if (!hasRole(actor, "ADMIN")) {
    redirect("/recepcao");
  }

  return (
    <AppShell actor={actor} accountName={tenant.accountName} clinic={tenant.shellClinic}>
      <AdminDashboardClient />
    </AppShell>
  );
}
