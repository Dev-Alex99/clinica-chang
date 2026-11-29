import { redirect } from "next/navigation";
import { FinanceiroClient } from "@/components/financeiro/financeiro-client";
import { AppShell } from "@/components/layout/app-shell";
import { hasAnyRole, hasRole } from "@/lib/auth/roles";
import { getCurrentActor } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

export default async function FinanceiroPage() {
  const actor = await getCurrentActor();

  if (actor === null) {
    redirect("/login");
  }

  if (!hasAnyRole(actor, ["SECRETARY", "ADMIN"])) {
    redirect("/atendimento");
  }

  return (
    <AppShell actor={actor} activePath="/financeiro">
      <FinanceiroClient isAdmin={hasRole(actor, "ADMIN")} />
    </AppShell>
  );
}
