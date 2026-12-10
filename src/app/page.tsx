import { redirect } from "next/navigation";
import { hasAnyRole } from "@/lib/auth/roles";
import { requireTenantPageContext } from "@/lib/auth/tenant-context";

export default async function HomePage() {
  const { actor } = await requireTenantPageContext();

  if (hasAnyRole(actor, ["SECRETARY", "ADMIN"])) {
    redirect("/recepcao");
  }

  if (hasAnyRole(actor, ["DOCTOR", "PSYCHOLOGIST"])) {
    redirect("/atendimento");
  }

  redirect("/login");
}
