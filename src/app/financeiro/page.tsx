import { redirect } from "next/navigation";
import { FinanceiroClient } from "@/components/financeiro/financeiro-client";
import { AppShell } from "@/components/layout/app-shell";
import { hasAnyRole, hasRole } from "@/lib/auth/roles";
import { requireTenantPageContext } from "@/lib/auth/tenant-context";

export const dynamic = "force-dynamic";

export default async function FinanceiroPage() {
  const tenant = await requireTenantPageContext();
  const { actor } = tenant;

  if (!hasAnyRole(actor, ["SECRETARY", "ADMIN"])) {
    redirect("/atendimento");
  }

  return (
    <AppShell actor={actor} accountName={tenant.accountName} clinic={tenant.shellClinic}>
      <FinanceiroClient isAdmin={hasRole(actor, "ADMIN")} />
    </AppShell>
  );
}
